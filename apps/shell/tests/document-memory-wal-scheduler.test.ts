import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MaintenanceScheduler } from '../src/main/document-memory/runtime/maintenance-scheduler'
import { DocumentMemoryStore } from '../src/main/document-memory/store'
import {
  WAL_CHECKPOINT_THRESHOLD_BYTES,
  WalPressure,
  walFileBytes,
} from '../src/main/document-memory/storage/wal'
import type { WorkerReply, WorkerRequest } from '../src/main/document-memory/worker-types'

describe('WAL checkpoint scheduling and back-pressure', () => {
  let dir: string
  let store: DocumentMemoryStore
  let scheduler: MaintenanceScheduler | undefined
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'genoffice-walsched-'))
    store = new DocumentMemoryStore(join(dir, 'document-memory.db'), { role: 'search' })
  })
  afterEach(() => {
    scheduler?.dispose()
    scheduler = undefined
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  function grow(bytes: number): void {
    const db = store.rawDb
    db.exec('CREATE TABLE IF NOT EXISTS wal_filler(id INTEGER PRIMARY KEY, b BLOB)')
    for (let written = 0; written < bytes; written += 1_000_000)
      db.exec('INSERT INTO wal_filler(b) VALUES (randomblob(1000000))')
  }

  function build(): { requests: WorkerRequest[]; timeouts: Array<number | undefined> } {
    const requests: WorkerRequest[] = []
    const timeouts: Array<number | undefined> = []
    scheduler = new MaintenanceScheduler({
      store,
      askWorker: async (req, timeoutMs): Promise<WorkerReply | null> => {
        requests.push(req)
        timeouts.push(timeoutMs)
        return { id: requests.length, result: { walBytesAfter: 123 } } as WorkerReply
      },
    })
    return { requests, timeouts }
  }

  it('WALS-01: a small log is left alone, a log above the threshold is sent to the worker (never checkpointed on the main thread)', async () => {
    const { requests, timeouts } = build()
    await scheduler!.runWalCheckpoint()
    expect(requests).toEqual([])
    expect(scheduler!.getWalBytes()).toBeLessThan(WAL_CHECKPOINT_THRESHOLD_BYTES)

    grow(WAL_CHECKPOINT_THRESHOLD_BYTES + 2_000_000)
    expect(await walFileBytes(store.dbPath)).toBeGreaterThan(WAL_CHECKPOINT_THRESHOLD_BYTES)
    await scheduler!.runWalCheckpoint()
    expect(requests).toEqual([{ type: 'wal-checkpoint', truncate: true }])
    expect(timeouts[0]).toBeGreaterThanOrEqual(120_000) // a backlog copy may take minutes
    expect(scheduler!.getWalBytes()).toBe(123) // the worker's report is what diagnostics show
  })

  it('WALS-02: only one checkpoint request at a time; a failing worker never throws out of maintenance', async () => {
    grow(WAL_CHECKPOINT_THRESHOLD_BYTES + 2_000_000)
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let calls = 0
    scheduler = new MaintenanceScheduler({
      store,
      askWorker: async (): Promise<WorkerReply | null> => {
        calls++
        await gate
        throw new Error('worker restarted')
      },
    })
    const first = scheduler.runWalCheckpoint()
    await scheduler.runWalCheckpoint() // returns at once: one is in flight
    release()
    await expect(first).resolves.toBeUndefined()
    expect(calls).toBe(1)
  })

  it('WALP-01: writers pass at once while the log is within budget', async () => {
    let asked = 0
    const pressure = new WalPressure('x', {
      sizeOf: async () => 1_000,
      budgetBytes: 10_000,
      onPressure: () => asked++,
    })
    await pressure.relief()
    expect(pressure.held).toBe(0)
    expect(asked).toBe(0)
  })

  it('WALP-02: over budget, the writer waits asynchronously, asks for a checkpoint, and goes on when the log shrinks', async () => {
    let size = 90_000
    let now = 0
    let asked = 0
    const pressure = new WalPressure('x', {
      sizeOf: async () => size,
      budgetBytes: 10_000,
      refreshMs: 100,
      pauseMs: 50,
      now: () => now,
      sleep: async (ms) => {
        now += ms
        if (now >= 400) size = 2_000 // the checkpoint finished
      },
      onPressure: () => asked++,
    })
    await pressure.relief()
    expect(pressure.held).toBe(1)
    expect(asked).toBeGreaterThanOrEqual(1)
    expect(pressure.walBytes).toBe(2_000)
  })

  it('WALP-03: a log that never shrinks (a reader that never lets go) holds a writer only for the maximum wait', async () => {
    let now = 0
    const pressure = new WalPressure('x', {
      sizeOf: async () => 90_000,
      budgetBytes: 10_000,
      maxWaitMs: 1_000,
      pauseMs: 100,
      now: () => now,
      sleep: async (ms) => void (now += ms),
    })
    await pressure.relief()
    expect(now).toBeGreaterThanOrEqual(1_000)
    expect(now).toBeLessThan(1_500)
  })

  it('WALP-04: a stopped owner is not kept waiting', async () => {
    let now = 0
    const pressure = new WalPressure('x', {
      sizeOf: async () => 90_000,
      budgetBytes: 10_000,
      now: () => now,
      sleep: async (ms) => void (now += ms),
    })
    await pressure.relief(() => false)
    expect(now).toBe(0)
  })
})
