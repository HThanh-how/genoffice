import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BUSY_RETRY_ATTEMPTS,
  MAIN_THREAD_BUSY_TIMEOUT_MS,
  WAL_JOURNAL_SIZE_LIMIT_BYTES,
  WORKER_BUSY_TIMEOUT_MS,
  beginImmediateAsync,
  busyBackoffMs,
  isBusyError,
  resetBusyWarnings,
  retryBusy,
  warnBusyOnce,
  withBusyTimeout,
} from '../src/main/document-memory/storage/busy'
import { openDatabase } from '../src/main/document-memory/storage/database'
import { DocumentMemoryStore } from '../src/main/document-memory/store'

const busy = (): Error =>
  Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 })

describe('lock errors and asynchronous retry (main thread must not wait inside SQLite)', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'genoffice-busy-'))
    resetBusyWarnings()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(dir, { recursive: true, force: true })
  })

  it('BUSY-01: recognizes the lock errors SQLite and node:sqlite produce, and nothing else', () => {
    expect(isBusyError(busy())).toBe(true)
    expect(isBusyError(new Error('database table is locked'))).toBe(true)
    expect(isBusyError(Object.assign(new Error('x'), { errcode: 517 }))).toBe(true) // SQLITE_BUSY_SNAPSHOT
    expect(isBusyError(Object.assign(new Error('x'), { errcode: 6 }))).toBe(true) // SQLITE_LOCKED
    expect(isBusyError(new Error('SQLITE_BUSY: cannot start a transaction'))).toBe(true)
    expect(isBusyError(new Error('no such table: documents'))).toBe(false)
    expect(isBusyError(Object.assign(new Error('constraint failed'), { errcode: 19 }))).toBe(false)
    expect(isBusyError(null)).toBe(false)
    expect(isBusyError('database is locked')).toBe(false)
  })

  it('BUSY-02: retryBusy repeats only lock errors, with growing asynchronous pauses', async () => {
    const waits: number[] = []
    let calls = 0
    const value = await retryBusy(
      () => {
        calls++
        if (calls < 4) throw busy()
        return 'done'
      },
      { sleep: async (ms) => void waits.push(ms) },
    )
    expect(value).toBe('done')
    expect(calls).toBe(4)
    expect(waits).toEqual([25, 50, 100])
    expect(busyBackoffMs(30)).toBe(400)

    let other = 0
    await expect(
      retryBusy(
        () => {
          other++
          throw new Error('no such table: documents')
        },
        { sleep: async () => undefined },
      ),
    ).rejects.toThrow('no such table')
    expect(other).toBe(1)
  })

  it('BUSY-03: gives up after the attempts with the original error, or as soon as the work is superseded', async () => {
    let calls = 0
    await expect(
      retryBusy(
        () => {
          calls++
          throw busy()
        },
        { attempts: 5, sleep: async () => undefined },
      ),
    ).rejects.toThrow('database is locked')
    expect(calls).toBe(5)
    expect(BUSY_RETRY_ATTEMPTS).toBeGreaterThan(10)

    let stopped = false
    let n = 0
    await expect(
      retryBusy(
        () => {
          n++
          throw busy()
        },
        {
          sleep: async () => {
            stopped = true
          },
          shouldContinue: () => !stopped,
        },
      ),
    ).rejects.toThrow('database is locked')
    expect(n).toBe(2) // one retry happened, then the work was no longer wanted
  })

  it('BUSY-04: warnBusyOnce writes one line per operation and interval', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(warnBusyOnce('recordTransientError', busy(), 1_000)).toBe(true)
    expect(warnBusyOnce('recordTransientError', busy(), 2_000)).toBe(false)
    expect(warnBusyOnce('remember', busy(), 2_000)).toBe(true)
    expect(warnBusyOnce('recordTransientError', busy(), 62_000)).toBe(true)
    expect(warn).toHaveBeenCalledTimes(3)
    expect(String(warn.mock.calls[0]?.[0])).toContain('recordTransientError')
  })

  it('BUSY-05: connection roles: main thread waits ~150 ms, worker 5 s, both cap the WAL file', () => {
    const main = openDatabase(join(dir, 'main.db'), { role: 'search' })
    const worker = openDatabase(join(dir, 'worker.db'), { role: 'worker' })
    const pragma = (db: DatabaseSync, name: string): number =>
      Number(Object.values(db.prepare(`PRAGMA ${name}`).get() as Record<string, number>)[0])
    expect(MAIN_THREAD_BUSY_TIMEOUT_MS).toBeLessThanOrEqual(200)
    expect(pragma(main, 'busy_timeout')).toBe(MAIN_THREAD_BUSY_TIMEOUT_MS)
    expect(pragma(worker, 'busy_timeout')).toBe(WORKER_BUSY_TIMEOUT_MS)
    expect(pragma(main, 'wal_autocheckpoint')).toBe(0)
    expect(pragma(worker, 'wal_autocheckpoint')).toBe(1000)
    expect(pragma(main, 'journal_size_limit')).toBe(WAL_JOURNAL_SIZE_LIMIT_BYTES)
    expect(pragma(worker, 'journal_size_limit')).toBe(WAL_JOURNAL_SIZE_LIMIT_BYTES)
    main.close()
    worker.close()
  })

  it('BUSY-06: a write behind a held lock fails within the short timeout, not after 5 s', () => {
    const dbPath = join(dir, 'document-memory.db')
    const store = new DocumentMemoryStore(dbPath, { role: 'search' })
    const holder = new DatabaseSync(dbPath)
    holder.exec('BEGIN IMMEDIATE')
    const started = performance.now()
    let error: unknown
    try {
      store.recordTransientError(join(dir, 'a.docx'), 'x')
    } catch (e) {
      error = e
    }
    const waited = performance.now() - started
    holder.exec('ROLLBACK')
    holder.close()
    store.close()
    expect(isBusyError(error)).toBe(true)
    expect(waited).toBeLessThan(1_000)
  })

  it('BUSY-07: beginImmediateAsync waits for the lock without blocking the event loop', async () => {
    const dbPath = join(dir, 'a.db')
    const db = openDatabase(dbPath, { role: 'search' })
    const holder = new DatabaseSync(dbPath)
    holder.exec('BEGIN IMMEDIATE')
    setTimeout(() => holder.exec('COMMIT'), 700)

    let longestGap = 0
    let last = performance.now()
    const probe = setInterval(() => {
      const now = performance.now()
      longestGap = Math.max(longestGap, now - last)
      last = now
    }, 5)
    const started = performance.now()
    await beginImmediateAsync(db)
    const waited = performance.now() - started
    db.exec('ROLLBACK')
    clearInterval(probe)
    holder.close()
    db.close()

    expect(waited).toBeGreaterThanOrEqual(600)
    // every attempt blocked at most the busy timeout; in between the loop kept turning
    expect(longestGap).toBeLessThan(MAIN_THREAD_BUSY_TIMEOUT_MS + 250)
  })

  it('BUSY-08: withBusyTimeout restores the connection timeout', () => {
    const db = openDatabase(join(dir, 'b.db'), { role: 'search' })
    const read = (): number =>
      Number((db.prepare('PRAGMA busy_timeout').get() as { timeout: number }).timeout)
    expect(read()).toBe(MAIN_THREAD_BUSY_TIMEOUT_MS)
    const inside = withBusyTimeout(db, 10, read)
    expect(inside).toBe(10)
    expect(read()).toBe(MAIN_THREAD_BUSY_TIMEOUT_MS)
    db.close()
  })
})
