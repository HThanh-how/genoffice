import { setTimeout as sleepMs } from 'node:timers/promises'
import type { DatabaseSync } from 'node:sqlite'

/**
 * Lock-wait policy of the document-memory database.
 *
 * Two connections write to the same file: the main process (extraction results, folder reconcile, status rows)
 * and the indexing worker (FTS merge, GC, vacuum, compaction, WAL checkpoints). SQLite lets only one of them hold the
 * write lock; the other waits inside `sqlite3_busy_timeout`. A wait is a synchronous native call, so on the main
 * thread a 5 s timeout is a 5 s freeze of every window ("Not responding"). The main thread therefore waits a
 * fraction of a frame budget only and retries asynchronously (`retryBusy`, `beginImmediateAsync`), giving the
 * event loop back between attempts. The worker has nothing else to serve and keeps the long wait.
 */
export const MAIN_THREAD_BUSY_TIMEOUT_MS = 150
export const WORKER_BUSY_TIMEOUT_MS = 5_000

/** Keeps the WAL file from staying huge: after a checkpoint resets it, the file is cut back to this size. */
export const WAL_JOURNAL_SIZE_LIMIT_BYTES = 64 * 1024 * 1024

/** Backoff of an asynchronous retry: 25, 50, 100, 200, 400, 400 ... ms (a retry itself waits at most the busy timeout). */
export const BUSY_RETRY_BASE_MS = 25
export const BUSY_RETRY_MAX_DELAY_MS = 400
/** About 10 s of waiting in total before the operation gives up and reports the lock to its caller. */
export const BUSY_RETRY_ATTEMPTS = 30

/** True for "database is locked" / "database table is locked" (SQLITE_BUSY, SQLITE_LOCKED, extended codes included). */
export function isBusyError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const e = error as { errcode?: unknown; message?: unknown; errstr?: unknown }
  if (typeof e.errcode === 'number') {
    const primary = e.errcode & 0xff
    if (primary === 5 || primary === 6) return true
  }
  const text = `${typeof e.message === 'string' ? e.message : ''} ${typeof e.errstr === 'string' ? e.errstr : ''}`
  return /database (table )?is locked|SQLITE_BUSY|SQLITE_LOCKED/i.test(text)
}

export interface BusyRetryOptions {
  attempts?: number
  baseDelayMs?: number
  maxDelayMs?: number
  /** Return false to stop retrying (shutdown, superseded work); the last busy error is thrown. */
  shouldContinue?: () => boolean
  /** Called before each wait with the 1-based retry number. */
  onRetry?: (retry: number, delayMs: number) => void
  /** Replaces the timer (tests). */
  sleep?: (ms: number) => Promise<void>
}

export function busyBackoffMs(
  retry: number,
  base = BUSY_RETRY_BASE_MS,
  max = BUSY_RETRY_MAX_DELAY_MS,
): number {
  return Math.min(max, base * 2 ** Math.max(0, retry - 1))
}

/**
 * Runs a synchronous database operation and, while it fails with a lock error, waits asynchronously (the event loop
 * keeps running) and tries again. Errors that are not lock errors, and the last lock error, are thrown unchanged.
 * `fn` must leave the database in a state where a new attempt is safe (no transaction left open).
 */
export async function retryBusy<T>(
  fn: () => T | Promise<T>,
  options: BusyRetryOptions = {},
): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? BUSY_RETRY_ATTEMPTS)
  const sleep = options.sleep ?? ((ms: number) => sleepMs(ms).then(() => undefined))
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (error) {
      if (!isBusyError(error) || attempt >= attempts) throw error
      if (options.shouldContinue && !options.shouldContinue()) throw error
      const delay = busyBackoffMs(attempt, options.baseDelayMs, options.maxDelayMs)
      options.onRetry?.(attempt, delay)
      await sleep(delay)
    }
  }
}

/**
 * `BEGIN IMMEDIATE` that never freezes the thread for long: each attempt waits at most the connection's busy timeout
 * (150 ms on the main thread), the pauses in between are asynchronous. Throws the lock error after the attempts.
 */
export function beginImmediateAsync(
  db: DatabaseSync,
  options: BusyRetryOptions = {},
): Promise<void> {
  return retryBusy(() => {
    db.exec('BEGIN IMMEDIATE')
  }, options)
}

const lastWarnAt = new Map<string, number>()

/**
 * One log line per operation and minute: a lock that is held for long must not flood the log with one line per retry.
 * Returns true when the line was written (tests).
 */
export function warnBusyOnce(
  operation: string,
  error: unknown,
  now = Date.now(),
  intervalMs = 60_000,
): boolean {
  const last = lastWarnAt.get(operation)
  if (last !== undefined && now - last < intervalMs) return false
  lastWarnAt.set(operation, now)
  const message = error instanceof Error ? error.message : String(error)
  console.warn(`[document-memory] ${operation}: database busy, will retry later (${message})`)
  return true
}

export function resetBusyWarnings(): void {
  lastWarnAt.clear()
}

/**
 * Runs `fn` with a different busy timeout on this connection and restores the previous one afterwards.
 * For code that has to wait longer (or not at all) than the connection default for one statement.
 */
export function withBusyTimeout<T>(db: DatabaseSync, timeoutMs: number, fn: () => T): T {
  let previous: number | undefined
  try {
    const row = db.prepare('PRAGMA busy_timeout').get() as
      { timeout?: number; busy_timeout?: number } | undefined
    previous = Number(row?.timeout ?? row?.busy_timeout)
    if (!Number.isFinite(previous)) previous = undefined
    db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.trunc(timeoutMs))}`)
  } catch {
    previous = undefined
  }
  try {
    return fn()
  } finally {
    if (previous !== undefined) {
      try {
        db.exec(`PRAGMA busy_timeout = ${previous}`)
      } catch {
        // connection closed meanwhile
      }
    }
  }
}

/**
 * `retryBusy` for background work that may simply be left for a later pass: a lock that outlasts the retries is reported
 * with one log line (`warnBusyOnce`) and the result is `undefined`; any other error is still thrown.
 */
export async function retryBusyQuiet<T>(
  operation: string,
  fn: () => T | Promise<T>,
  options: BusyRetryOptions = {},
): Promise<T | undefined> {
  try {
    return await retryBusy(fn, options)
  } catch (error) {
    if (!isBusyError(error)) throw error
    warnBusyOnce(operation, error)
    return undefined
  }
}
