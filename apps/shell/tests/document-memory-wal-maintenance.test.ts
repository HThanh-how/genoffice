import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  WAL_CHECKPOINT_THRESHOLD_BYTES,
  checkpointPassive,
  checkpointTruncate,
  checkpointTwoPhase,
  runWalMaintenance,
  shouldCheckpoint,
  walFileBytes,
} from '../src/main/document-memory/storage/wal'
import { compactAfterRetentionBatch } from '../src/main/document-memory/runtime/retention-compaction'
import { logicalDatabaseBytes } from '../src/main/document-memory/runtime/redundancy-compaction'

const walSize = (dbPath: string): number =>
  existsSync(`${dbPath}-wal`) ? statSync(`${dbPath}-wal`).size : 0

/** A database whose log holds `rows` writes that nobody has copied back (autocheckpoint off, like the main thread). */
function logged(dbPath: string, rows = 400): DatabaseSync {
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; PRAGMA synchronous = NORMAL')
  db.exec('CREATE TABLE IF NOT EXISTS t(id INTEGER PRIMARY KEY, b BLOB)')
  for (let i = 0; i < rows; i++) db.exec(`INSERT INTO t(b) VALUES (randomblob(4000))`)
  return db
}

describe('WAL maintenance (the log must not grow without bound)', () => {
  let dir: string
  let dbPath: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'genoffice-wal-'))
    dbPath = join(dir, 'document-memory.db')
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('WAL-01: PASSIVE copies the whole log into the database and leaves the writers alone', () => {
    const db = logged(dbPath)
    expect(walSize(dbPath)).toBeGreaterThan(1_000_000)
    const writer = new DatabaseSync(dbPath)
    writer.exec('PRAGMA busy_timeout = 0')
    writer.exec('BEGIN IMMEDIATE') // another connection holds the write lock: PASSIVE does not need it
    const result = checkpointPassive(db)
    writer.exec('ROLLBACK')
    writer.close()
    expect(result.mode).toBe('passive')
    expect(result.busy).toBe(false)
    expect(result.logFrames).toBeGreaterThan(0)
    expect(result.checkpointedFrames).toBe(result.logFrames)
    db.close()
  })

  it('WAL-02: TRUNCATE gives up at once when the lock is held and reports busy instead of waiting', () => {
    const db = logged(dbPath, 50)
    const other = new DatabaseSync(dbPath)
    other.exec('BEGIN IMMEDIATE')
    const started = performance.now()
    const result = checkpointTruncate(db, 50)
    const waited = performance.now() - started
    other.exec('ROLLBACK')
    other.close()
    expect(result.busy).toBe(true)
    expect(result.truncated).toBe(false)
    expect(waited).toBeLessThan(1_000)
    db.close()
  })

  it('WAL-03: two phases: PASSIVE always, TRUNCATE only when little is left, and it empties the file', () => {
    const db = logged(dbPath)
    const before = walSize(dbPath)
    expect(before).toBeGreaterThan(1_000_000)
    const result = checkpointTwoPhase(db)
    expect(result.passive.busy).toBe(false)
    expect(result.truncate?.truncated).toBe(true)
    expect(result.walEmptied).toBe(true)
    expect(walSize(dbPath)).toBe(0)
    db.close()
  })

  it('WAL-04: a reader on an old snapshot keeps the tail: no TRUNCATE is attempted, nothing blocks', () => {
    const db = logged(dbPath, 100)
    const reader = new DatabaseSync(dbPath)
    reader.exec('BEGIN')
    reader.prepare('SELECT count(*) AS n FROM t').get() // pins the snapshot
    for (let i = 0; i < 300; i++) db.exec('INSERT INTO t(b) VALUES (randomblob(4000))')
    const result = checkpointTwoPhase(db, { tailFrames: 16 })
    expect(result.passive.checkpointedFrames).toBeLessThan(result.passive.logFrames)
    expect(result.truncate).toBeUndefined()
    expect(result.walEmptied).toBe(false)
    reader.exec('COMMIT')
    reader.close()
    // the reader is gone: the next pass finishes the job
    expect(checkpointTwoPhase(db).walEmptied).toBe(true)
    db.close()
  })

  it('WAL-05: runWalMaintenance reports sizes before and after, and never throws', async () => {
    const db = logged(dbPath)
    const report = await runWalMaintenance(db, dbPath, { truncate: true })
    expect(report.walBytesBefore).toBeGreaterThan(1_000_000)
    expect(report.walBytesAfter).toBe(0)
    expect(report.truncated).toBe(true)
    db.close()
    // a closed connection is reported as busy, not thrown
    const closed = await runWalMaintenance(db, dbPath, { truncate: true })
    expect(closed.passiveBusy).toBe(true)
  })

  it('WAL-06: the threshold decides when the periodic maintenance asks the worker', async () => {
    expect(shouldCheckpoint(WAL_CHECKPOINT_THRESHOLD_BYTES - 1)).toBe(false)
    expect(shouldCheckpoint(WAL_CHECKPOINT_THRESHOLD_BYTES)).toBe(true)
    expect(await walFileBytes(join(dir, 'missing.db'))).toBe(0)
  })

  it('WAL-07: retention compaction and size measurement no longer take the write lock for the whole copy', () => {
    const db = logged(dbPath)
    const other = new DatabaseSync(dbPath)
    other.exec('PRAGMA busy_timeout = 0')
    // a bare wal_checkpoint(TRUNCATE) needs the write lock; with it held by someone else it used to wait out the busy timeout
    other.exec('BEGIN IMMEDIATE')
    db.exec('PRAGMA busy_timeout = 5000')
    const started = performance.now()
    const compacted = compactAfterRetentionBatch(db)
    const bytes = logicalDatabaseBytes(db)
    const waited = performance.now() - started
    other.exec('ROLLBACK')
    other.close()
    expect(compacted.walTruncated).toBe(false) // could not truncate now: reported, not thrown
    expect(bytes).toBeGreaterThan(0)
    expect(waited).toBeLessThan(2_000) // two TRUNCATE attempts of at most ~100 ms each, not 2 x 5 s
    db.close()
  })
})
