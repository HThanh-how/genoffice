import { DatabaseSync } from 'node:sqlite'
import { chmodSync } from 'node:fs'
import { resolve } from 'node:path'
import { defaultSqliteCacheKiB } from '../memory-tier'
import { applyCanonicalSchemaV3 } from './schema-v3'
import { OcrSidecar } from '../ocr-sidecar'
import {
  MAIN_THREAD_BUSY_TIMEOUT_MS,
  WAL_JOURNAL_SIZE_LIMIT_BYTES,
  WORKER_BUSY_TIMEOUT_MS,
} from './busy'

export interface DatabaseOpenOptions {
  role?: 'search' | 'worker'
  cacheKiB?: number
  /** Lock wait once the database is open; default 150 ms for the main-thread ('search') role, 5 s for the worker. */
  busyTimeoutMs?: number
}

/**
 * Opens and initializes a SQLite DatabaseSync handle configured according to V3 standards.
 *
 * The 'search' role is the main-thread connection: it waits for a lock at most `MAIN_THREAD_BUSY_TIMEOUT_MS` (see
 * busy.ts) and never checkpoints by itself; the 'worker' role waits long and checkpoints after its own commits.
 * Opening (schema creation, migrations) keeps the long wait on both: it runs once, before the app serves windows.
 */
export function openDatabase(dbPath: string, options: DatabaseOpenOptions = {}): DatabaseSync {
  const db = new DatabaseSync(dbPath)
  const isWorker = (options.role ?? 'search') === 'worker'
  const walCheckpointPragma = isWorker
    ? 'PRAGMA wal_autocheckpoint = 1000;'
    : 'PRAGMA wal_autocheckpoint = 0;'
  const mmapPragma =
    process.platform === 'win32' ? 'PRAGMA mmap_size = 0;' : 'PRAGMA mmap_size = 67108864;'
  db.exec(
    `PRAGMA busy_timeout = ${WORKER_BUSY_TIMEOUT_MS}; PRAGMA auto_vacuum = INCREMENTAL; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA temp_store = MEMORY; ${mmapPragma} ${walCheckpointPragma} PRAGMA journal_size_limit = ${WAL_JOURNAL_SIZE_LIMIT_BYTES};`,
  )
  const cacheKiB = options.cacheKiB ?? defaultSqliteCacheKiB(options.role ?? 'search')
  db.exec(`PRAGMA cache_size = -${cacheKiB};`)

  applyCanonicalSchemaV3(db)
  OcrSidecar.ensureSchema(db)

  const busyTimeoutMs =
    options.busyTimeoutMs ?? (isWorker ? WORKER_BUSY_TIMEOUT_MS : MAIN_THREAD_BUSY_TIMEOUT_MS)
  db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.trunc(busyTimeoutMs))};`)

  try {
    chmodSync(resolve(dbPath), 0o600)
  } catch (err: unknown) {
    // Some filesystems or test environments do not support chmod.
    console.debug('[database] chmod not supported on filesystem:', err)
  }

  return db
}

/**
 * Runs a function within an IMMEDIATE transaction.
 */
export function runTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    try {
      db.exec('ROLLBACK')
    } catch (rollbackErr: unknown) {
      // Ignore rollback failure if already terminated.
      console.debug('[database] rollback terminated or superseded:', rollbackErr)
    }
    throw err
  }
}
