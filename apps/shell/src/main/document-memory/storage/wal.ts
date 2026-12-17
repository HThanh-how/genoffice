import type { DatabaseSync } from 'node:sqlite'
import { stat } from 'node:fs/promises'
import { withBusyTimeout } from './busy'

/**
 * Write-ahead-log maintenance of the document-memory database.
 *
 * The main-thread connection never checkpoints on its own (`wal_autocheckpoint = 0`: copying a few MB of WAL into a
 * multi-GB file on a slow drive inside a COMMIT would be a stall), and the indexing worker only checkpoints when it
 * commits something itself. Without a deliberate checkpoint the WAL grows with every main-thread write (a log of
 * 824 MB next to a 2.85 GB database). The indexing worker therefore runs `checkpointPassive` whenever the periodic
 * maintenance finds the WAL above `WAL_CHECKPOINT_THRESHOLD_BYTES`.
 *
 * PASSIVE copies pages without taking the write lock, so the main thread keeps writing meanwhile; the file is cut
 * back by `journal_size_limit` the next time a writer restarts the log. TRUNCATE (shrink to zero) takes the write
 * lock for as long as it copies, so it only runs when almost nothing is left to copy (`checkpointTwoPhase`).
 */
export const WAL_CHECKPOINT_THRESHOLD_BYTES = 16 * 1024 * 1024
/** A WAL above this is an alarm signal in diagnostics (target: below, always). */
export const WAL_BUDGET_BYTES = 64 * 1024 * 1024
/** What may be left in the log (frames of 4 KiB) for the TRUNCATE phase to still be cheap: 2 MiB. */
export const TRUNCATE_TAIL_FRAMES = 512
/**
 * The TRUNCATE phase does not wait at all: it takes the write lock and the readers' marks if they are free right now and
 * reports busy otherwise. A TRUNCATE that waits for readers (any busy timeout above zero) holds the write lock the whole
 * time and keeps new readers - the main thread's reads included - out of the log until it gives up: measured at 600-1450 ms
 * of frozen event loop per attempt with a 500 ms timeout. The periodic maintenance tries again later instead.
 */
export const TRUNCATE_BUSY_TIMEOUT_MS = 0
export const MAINTENANCE_TRUNCATE_ATTEMPTS = 6
export const MAINTENANCE_TRUNCATE_PAUSE_MS = 250

export interface WalCheckpointResult {
  mode: 'passive' | 'truncate'
  /** SQLite reported busy: a reader or writer kept the checkpoint from finishing. */
  busy: boolean
  /** Frames in the log after the call. */
  logFrames: number
  /** Frames copied into the database file so far. */
  checkpointedFrames: number
  elapsedMs: number
  /** The log file was shrunk to zero (TRUNCATE only). */
  truncated: boolean
}

function readCheckpointRow(row: unknown): { busy: number; log: number; checkpointed: number } {
  const r = (row ?? {}) as { busy?: unknown; log?: unknown; checkpointed?: unknown }
  return {
    busy: Number(r.busy ?? 0),
    log: Number(r.log ?? 0),
    checkpointed: Number(r.checkpointed ?? 0),
  }
}

/** Never throws for a lock: reports it as `busy`. */
export function checkpointPassive(
  db: DatabaseSync,
  now: () => number = Date.now,
): WalCheckpointResult {
  const started = now()
  try {
    const row = readCheckpointRow(db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get())
    return {
      mode: 'passive',
      busy: row.busy !== 0,
      logFrames: row.log,
      checkpointedFrames: row.checkpointed,
      elapsedMs: now() - started,
      truncated: false,
    }
  } catch {
    return {
      mode: 'passive',
      busy: true,
      logFrames: -1,
      checkpointedFrames: -1,
      elapsedMs: now() - started,
      truncated: false,
    }
  }
}

/** TRUNCATE with a short lock wait: either it gets the writer lock at once or it reports `busy` and leaves. */
export function checkpointTruncate(
  db: DatabaseSync,
  busyTimeoutMs: number = TRUNCATE_BUSY_TIMEOUT_MS,
  now: () => number = Date.now,
): WalCheckpointResult {
  const started = now()
  try {
    const row = withBusyTimeout(db, busyTimeoutMs, () =>
      readCheckpointRow(db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()),
    )
    return {
      mode: 'truncate',
      busy: row.busy !== 0,
      logFrames: row.log,
      checkpointedFrames: row.checkpointed,
      elapsedMs: now() - started,
      truncated: row.busy === 0,
    }
  } catch {
    return {
      mode: 'truncate',
      busy: true,
      logFrames: -1,
      checkpointedFrames: -1,
      elapsedMs: now() - started,
      truncated: false,
    }
  }
}

export interface TwoPhaseCheckpointResult {
  passive: WalCheckpointResult
  /** Absent when the tail was too large (or the PASSIVE pass was blocked) and TRUNCATE was not tried. */
  truncate?: WalCheckpointResult
  /** True when the log ended up empty. */
  walEmptied: boolean
}

/**
 * PASSIVE first (no writer lock, can be long), then TRUNCATE only when the part PASSIVE could not copy is small.
 * This replaces a bare `wal_checkpoint(TRUNCATE)`, which holds the write lock while it copies the whole log and made
 * the main thread wait out its busy timeout whenever the compaction lane ran it.
 */
export function checkpointTwoPhase(
  db: DatabaseSync,
  options: { tailFrames?: number; busyTimeoutMs?: number; now?: () => number } = {},
): TwoPhaseCheckpointResult {
  const passive = checkpointPassive(db, options.now)
  const tail =
    passive.logFrames >= 0
      ? passive.logFrames - passive.checkpointedFrames
      : Number.POSITIVE_INFINITY
  if (passive.logFrames === 0) return { passive, walEmptied: true }
  if (passive.logFrames < 0 || tail > (options.tailFrames ?? TRUNCATE_TAIL_FRAMES))
    return { passive, walEmptied: false }
  const truncate = checkpointTruncate(db, options.busyTimeoutMs, options.now)
  return { passive, truncate, walEmptied: truncate.truncated }
}

/** Size of `<db>-wal` in bytes (0 when there is none). Asynchronous: the file may sit on a slow drive. */
export async function walFileBytes(dbPath: string): Promise<number> {
  try {
    return (await stat(`${dbPath}-wal`)).size
  } catch {
    return 0
  }
}

export function shouldCheckpoint(
  walBytes: number,
  threshold: number = WAL_CHECKPOINT_THRESHOLD_BYTES,
): boolean {
  return walBytes >= threshold
}

export interface WalMaintenanceReport {
  walBytesBefore: number
  walBytesAfter: number
  /** PASSIVE could not finish (a reader still uses an older snapshot): the next run continues. */
  passiveBusy: boolean
  logFrames: number
  checkpointedFrames: number
  truncated: boolean
  elapsedMs: number
}

/**
 * One checkpoint pass for the indexing worker: PASSIVE, and TRUNCATE for the small tail when `truncate` is set
 * (idle maintenance, startup, clean exit). Never throws and never waits long for a lock.
 */
export async function runWalMaintenance(
  db: DatabaseSync,
  dbPath: string,
  options: { truncate?: boolean; now?: () => number } = {},
): Promise<WalMaintenanceReport> {
  const now = options.now ?? Date.now
  const started = now()
  const walBytesBefore = await walFileBytes(dbPath)
  let result: TwoPhaseCheckpointResult = options.truncate
    ? checkpointTwoPhase(db, { now, busyTimeoutMs: TRUNCATE_BUSY_TIMEOUT_MS })
    : { passive: checkpointPassive(db, now), walEmptied: false }
  // A reader that holds an old snapshot for a moment keeps the file from being emptied; try again a few times, with
  // pauses in which the worker's event loop is free. (The main thread does not wait for this: it retries its own writes.)
  for (
    let attempt = 1;
    options.truncate &&
    !result.walEmptied &&
    !result.passive.busy &&
    attempt < MAINTENANCE_TRUNCATE_ATTEMPTS;
    attempt++
  ) {
    await new Promise((resolve) => setTimeout(resolve, MAINTENANCE_TRUNCATE_PAUSE_MS))
    result = checkpointTwoPhase(db, { now, busyTimeoutMs: TRUNCATE_BUSY_TIMEOUT_MS })
  }
  const walBytesAfter = await walFileBytes(dbPath)
  const last = result.truncate ?? result.passive
  return {
    walBytesBefore,
    walBytesAfter,
    passiveBusy: result.passive.busy,
    logFrames: last.logFrames,
    checkpointedFrames: last.checkpointedFrames,
    truncated: result.walEmptied,
    elapsedMs: now() - started,
  }
}

export interface WalPressureOptions {
  budgetBytes?: number
  /** How long a measured size is trusted (the stat is cheap, but a reconcile asks thousands of times). */
  refreshMs?: number
  /** Longest a single caller is held back; after it the write goes ahead (a reader that never lets go must not freeze indexing). */
  maxWaitMs?: number
  pauseMs?: number
  /** Called (at most once per `refreshMs`) when the log is over budget: ask the worker for a checkpoint. */
  onPressure?: () => void
  sizeOf?: () => Promise<number>
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

/**
 * Back-pressure for main-thread writers while the log is over budget.
 *
 * A checkpoint cannot copy past the oldest reader's snapshot, so while some reader holds an old snapshot the log only
 * grows - and every read of the database gets slower with it (each page lookup walks the log's index). Writers that
 * can wait (folder reconcile, discovery) pause here, asynchronously, until the worker's checkpoint brings the log
 * back under budget, so the log is bounded by roughly the budget instead of by the write rate.
 */
export class WalPressure {
  private readonly budget: number
  private readonly refreshMs: number
  private readonly maxWaitMs: number
  private readonly pauseMs: number
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly sizeOf: () => Promise<number>
  private measuredAt = Number.NEGATIVE_INFINITY
  private bytes = 0
  private asked = Number.NEGATIVE_INFINITY
  private measuring: Promise<void> | null = null
  /** Times a caller was actually held back (diagnostics, tests). */
  held = 0

  constructor(
    dbPath: string,
    private readonly options: WalPressureOptions = {},
  ) {
    this.budget = options.budgetBytes ?? WAL_BUDGET_BYTES
    this.refreshMs = options.refreshMs ?? 500
    this.maxWaitMs = options.maxWaitMs ?? 15_000
    this.pauseMs = options.pauseMs ?? 100
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.sizeOf = options.sizeOf ?? (() => walFileBytes(dbPath))
  }

  /** Last measured size of the log in bytes. */
  get walBytes(): number {
    return this.bytes
  }

  private refresh(): Promise<void> {
    if (this.now() - this.measuredAt < this.refreshMs) return Promise.resolve()
    this.measuring ??= this.sizeOf()
      .then((bytes) => {
        this.bytes = bytes
        this.measuredAt = this.now()
      })
      .catch(() => {
        this.measuredAt = this.now()
      })
      .finally(() => {
        this.measuring = null
      })
    return this.measuring
  }

  /** Resolves at once while the log is within budget; otherwise after it shrank, or after `maxWaitMs`. */
  async relief(shouldContinue: () => boolean = () => true): Promise<void> {
    await this.refresh()
    if (this.bytes <= this.budget) return
    const started = this.now()
    this.held++
    while (this.bytes > this.budget && shouldContinue() && this.now() - started < this.maxWaitMs) {
      if (this.now() - this.asked >= this.refreshMs) {
        this.asked = this.now()
        try {
          this.options.onPressure?.()
        } catch {
          // asking for a checkpoint is best effort
        }
      }
      await this.sleep(this.pauseMs)
      this.measuredAt = Number.NEGATIVE_INFINITY
      await this.refresh()
    }
  }
}
