import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FreshnessCoordinator } from '../src/main/document-memory/runtime/freshness-coordinator'
import { PendingMetadataIntake } from '../src/main/document-memory/runtime/pending-metadata-intake'
import { FolderScanManager } from '../src/main/document-memory/folder-scan'
import { DocumentMemoryStore } from '../src/main/document-memory/store'
import { resetBusyWarnings } from '../src/main/document-memory/storage/busy'
import type { RootAvailability } from '../src/main/document-memory/root-availability'

const busy = (): Error =>
  Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 })

const reachable = {
  confirmPath: async () => true,
  checkPath: async () => true,
  shouldDeferSyncIo: () => false,
} as unknown as RootAvailability

describe('main-thread writes: lock waits are asynchronous and bounded', () => {
  let dir: string
  let dbPath: string
  let store: DocumentMemoryStore
  const files = (n: number): string[] =>
    Array.from({ length: n }, (_, i) => join(dir, 'root', `d${i % 7}`, `f${i}.docx`))

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'genoffice-mtw-'))
    dbPath = join(dir, 'document-memory.db')
    store = new DocumentMemoryStore(dbPath, { role: 'search' })
    resetBusyWarnings()
  })
  afterEach(() => {
    try {
      store.close()
    } catch {
      // closed by the test
    }
    vi.restoreAllMocks()
    vi.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
  })

  /** Marks the enrolled files as fully indexed, the state of a corpus after its first pass. */
  function markReady(paths: string[], mtimeMs: number, sizeBytes: number): void {
    const other = new DatabaseSync(dbPath)
    other.exec(
      `UPDATE documents SET status = 'ready', mtime_ms = ${mtimeMs}, size_bytes = ${sizeBytes}`,
    )
    other.close()
    void paths
  }

  it('MTW-01: reconcile does not touch rows that already match the disk (no statement per unchanged file)', async () => {
    const paths = files(300)
    for (const p of paths) store.enrollDiscoveredResult(p, 1_000, 2_000)
    markReady(paths, 1_000, 2_000)
    const coord = new FreshnessCoordinator({ store, roots: reachable })
    const enroll = vi.spyOn(store, 'enrollDiscoveredResult')
    const byPath = vi.spyOn(store, 'documentByPath')

    const listing = new Map(paths.map((p) => [p, { mtimeMs: 1_000, sizeBytes: 2_000 }]))
    const result = await coord.reconcileFolder(join(dir, 'root'), listing)

    expect(result).toEqual({ added: 0, changed: 0, moved: 0, removed: 0 })
    expect(enroll).not.toHaveBeenCalled()
    expect(byPath).not.toHaveBeenCalled()
  })

  it('MTW-02: changed, pending, new, media and OCR-fault files still take the full path', async () => {
    const paths = files(6)
    for (const p of paths) store.enrollDiscoveredResult(p, 1_000, 2_000)
    markReady(paths, 1_000, 2_000)
    const other = new DatabaseSync(dbPath)
    other.exec(
      `UPDATE documents SET status = 'pending' WHERE path = '${paths[1]!.replace(/'/g, "''")}'`,
    )
    other
      .prepare(
        "INSERT INTO ocr_local_failures(path, mtime_ms, size_bytes, attempts, code) VALUES (?, 1000, 2000, 0, 'missing')",
      )
      .run(paths[2]!)
    other.close()

    const coord = new FreshnessCoordinator({ store, roots: reachable })
    const enroll = vi.spyOn(store, 'enrollDiscoveredResult')
    const listing = new Map(paths.map((p) => [p, { mtimeMs: 1_000, sizeBytes: 2_000 }]))
    listing.set(paths[0]!, { mtimeMs: 1_001, sizeBytes: 2_000 }) // modified on disk
    const fresh = join(dir, 'root', 'new.docx')
    listing.set(fresh, { mtimeMs: 5, sizeBytes: 6 }) // never seen

    const result = await coord.reconcileFolder(join(dir, 'root'), listing)

    const asked = enroll.mock.calls.map((c) => c[0]).sort()
    expect(asked).toEqual([paths[0], paths[1], paths[2], fresh].sort())
    expect(result.changed).toBeGreaterThanOrEqual(1)
    expect(result.added).toBe(1)
    expect(store.documentByPath(fresh)).not.toBeNull()
  })

  it('MTW-03: a write lock held by another connection is waited out without freezing the event loop', async () => {
    const coord = new FreshnessCoordinator({ store, roots: reachable })
    const holder = new DatabaseSync(dbPath)
    holder.exec('BEGIN IMMEDIATE')
    setTimeout(() => holder.exec('COMMIT'), 800)

    let longestGap = 0
    let last = performance.now()
    const probe = setInterval(() => {
      const now = performance.now()
      longestGap = Math.max(longestGap, now - last)
      last = now
    }, 5)
    const listing = new Map(files(5).map((p) => [p, { mtimeMs: 1, sizeBytes: 2 }]))
    const started = performance.now()
    const result = await coord.reconcileFolder(join(dir, 'root'), listing)
    const took = performance.now() - started
    clearInterval(probe)
    holder.close()

    expect(result.added).toBe(5)
    expect(took).toBeGreaterThanOrEqual(700) // it really had to wait for the lock
    expect(longestGap).toBeLessThan(450) // ...and the loop kept turning (one attempt = 150 ms of lock wait)
  })

  it('MTW-04: a busy database during reconcile is reported as "busy" (retry later), not as a failed folder', async () => {
    const root = join(dir, 'company')
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, 'report.txt'), 'report')
    const reconcileFolder = vi.fn(async () => {
      throw busy()
    })
    const scanner = new FolderScanManager(join(dir, 'state'), {
      indexDiscoveredFile: () => true,
      reconcileFolder,
    })
    scanner.start(root)
    const until = async (check: () => boolean): Promise<void> => {
      const started = Date.now()
      while (!check()) {
        if (Date.now() - started > 3_000) throw new Error('timed out waiting for folder scan')
        await new Promise((r) => setTimeout(r, 10))
      }
    }
    await until(() => !scanner.status().running)
    expect(await scanner.reconcile(root)).toEqual({ ok: false, reason: 'busy' })
    expect(reconcileFolder).toHaveBeenCalledOnce()
    scanner.close()
  })

  it('MTW-04b: the first scan enrols files through a lock held for a while instead of recording errors', async () => {
    const root = join(dir, 'chosen')
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, 'a.txt'), 'a')
    let failures = 3
    const indexed: string[] = []
    const scanner = new FolderScanManager(join(dir, 'state2'), {
      indexDiscoveredFile: (p: string) => {
        if (failures-- > 0) throw busy()
        indexed.push(p)
        return true
      },
    })
    scanner.start(root)
    const started = Date.now()
    while (scanner.folders()[0]?.state !== 'complete') {
      if (Date.now() - started > 5_000)
        throw new Error(`scan did not complete: ${scanner.folders()[0]?.state}`)
      await new Promise((r) => setTimeout(r, 10))
    }
    expect(indexed).toHaveLength(1)
    expect(scanner.folders()[0]?.errors).toBe(0)
    scanner.close()
  })

  it('MTW-05: pending intake replay survives a locked database and replays later, asynchronously', async () => {
    vi.useFakeTimers()
    const calls: string[] = []
    let failures = 2
    const intake = new PendingMetadataIntake({
      isWriteReady: () => true,
      isAccountingReady: () => true,
      isFreeDiskReady: () => true,
      isStopped: () => false,
      isEnabled: () => true,
      onRemember: (p) => {
        calls.push(p)
        if (failures-- > 0) throw busy()
        return { outcome: 'admitted' }
      },
      onDiscovered: () => ({ outcome: 'enrolled' }),
    })
    const p = join(dir, 'a.docx')
    intake.enqueue(p, 'remember')
    await vi.advanceTimersByTimeAsync(0)
    await intake.triggerReplay()
    expect(intake.has(p)).toBe(true) // still queued: nothing lost, nothing thrown
    await vi.advanceTimersByTimeAsync(10_000)
    expect(intake.has(p)).toBe(false)
    expect(calls.length).toBeGreaterThanOrEqual(3)
    intake.close()
  })
})
