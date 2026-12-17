import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Worker } from 'node:worker_threads'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DocumentMemoryManager } from '../src/main/document-memory/manager'
import { resetBusyWarnings } from '../src/main/document-memory/storage/busy'
import { storageBudgetAckReply } from './helpers/storage-budget-ack'

const busy = (): Error =>
  Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 })

/** Answers the storage handshake (write-ready) and nothing else. */
class QuietWorker extends EventEmitter {
  postMessage(message: { id?: number; type?: string }): void {
    const ack = storageBudgetAckReply(message)
    if (ack) this.emit('message', ack)
  }
  terminate(): Promise<number> {
    return Promise.resolve(0)
  }
}

let dir: string
let manager: DocumentMemoryManager | undefined
const unhandled: unknown[] = []
const onUnhandled = (reason: unknown): void => {
  unhandled.push(reason)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'genoffice-mgr-busy-'))
  unhandled.length = 0
  resetBusyWarnings()
  process.on('unhandledRejection', onUnhandled)
})
afterEach(async () => {
  process.off('unhandledRejection', onUnhandled)
  await manager?.closeAsync()
  manager = undefined
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error('condition not reached in time')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

function create(): DocumentMemoryManager {
  return new DocumentMemoryManager(join(dir, 'user'), {
    workerFactory: () => new QuietWorker() as unknown as Worker,
    pollIntervalMs: 3_600_000,
    workerTimeoutMs: 500,
  })
}

type Internals = {
  isCurrent(p: string, gen: number, ep: number): boolean
  recordTransientSafe(p: string, err: string, gen: number, ep: number): Promise<void>
  currentGeneration(p: string): number
  epoch: number
  budgetCoord: { isWriteReady(): boolean }
}

describe('document-memory manager under a locked database', () => {
  it('MGR-BUSY-01: recordTransientError retries a held lock, then succeeds, without an unhandled rejection', async () => {
    manager = create()
    const internals = manager as unknown as Internals
    await until(() => internals.budgetCoord.isWriteReady())
    const file = join(dir, 'a.txt')
    writeFileSync(file, 'x')
    manager.store.enrollDiscoveredResult(file, 1, 1) // isCurrent() needs a known document
    vi.spyOn(internals, 'isCurrent').mockReturnValue(true) // the document is the current generation of its path
    const real = manager.store.recordTransientError.bind(manager.store)
    let calls = 0
    vi.spyOn(manager.store, 'recordTransientError').mockImplementation((...args) => {
      if (++calls <= 3) throw busy()
      return real(...args)
    })
    await internals.recordTransientSafe(
      file,
      'timed out',
      internals.currentGeneration(file),
      internals.epoch,
    )
    await new Promise((r) => setTimeout(r, 50))
    expect(calls).toBe(4)
    expect(unhandled).toEqual([])
  })

  it('MGR-BUSY-02: when the lock never goes away it gives up quietly (one warning line), the file stays as it was', async () => {
    manager = create()
    const internals = manager as unknown as Internals
    await until(() => internals.budgetCoord.isWriteReady())
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const file = join(dir, 'b.txt')
    writeFileSync(file, 'x')
    manager.store.enrollDiscoveredResult(file, 1, 1)
    vi.spyOn(internals, 'isCurrent').mockReturnValue(true) // the document is the current generation of its path
    let calls = 0
    vi.spyOn(manager.store, 'recordTransientError').mockImplementation(() => {
      calls++
      throw busy()
    })
    // a stopped manager ends the retries at once; the call still must not reject
    const pending = internals.recordTransientSafe(
      file,
      'timed out',
      internals.currentGeneration(file),
      internals.epoch,
    )
    await new Promise((r) => setTimeout(r, 200))
    await manager.closeAsync()
    await expect(pending).resolves.toBeUndefined()
    expect(calls).toBeGreaterThanOrEqual(1)
    expect(
      warn.mock.calls.filter((c) => String(c[0]).includes('recordTransientError')).length,
    ).toBe(1)
    expect(unhandled).toEqual([])
    manager = undefined
  })

  it('MGR-BUSY-03: remember() on a locked database parks the request in the pending intake and replays it', async () => {
    manager = create()
    const internals = manager as unknown as Internals
    await until(() => internals.budgetCoord.isWriteReady())
    await until(() => manager!.isWriteReady())
    const file = join(dir, 'c.txt')
    writeFileSync(file, 'hello world '.repeat(10))
    const real = manager.store.remember.bind(manager.store)
    let calls = 0
    vi.spyOn(manager.store, 'remember').mockImplementation((p: string) => {
      if (++calls === 1) throw busy()
      return real(p)
    })
    expect(() => manager!.remember(file)).not.toThrow()
    await until(() => manager!.store.documentByPath(file) !== null, 8000)
    expect(calls).toBeGreaterThanOrEqual(2)
    expect(unhandled).toEqual([])
  })
})
