/**
 * Synthetic reproduction of the main-thread database stalls (document-memory.db), runnable against any checkout
 * of the repository, so the same script measures the code before and after a fix.
 *
 *   tsx bench.ts build   <dir> [--docs 150000] [--ballast-mb 1200] [--wal-mb 800]
 *   tsx bench.ts run     <dir> [--seconds 40] [--new 3000] [--changed 3000]
 *   tsx bench.ts worker  <dbPath>            (internal: the indexing worker stand-in, started by `run`)
 *
 * GO_ROOT must point at the repository root whose sources are measured (default: the checkout this file is in).
 *
 * What it models (all of it is the real production code of that checkout, only the corpus is synthetic):
 *  - `build`  creates document-memory.db through DocumentMemoryStore (real schema), fills `documents` and the name
 *             projection like an indexed corpus, adds ballast to reach a multi-GB file, then leaves a large WAL behind
 *             (a writer that never checkpoints and a process that dies without closing, like the user's 824 MB WAL).
 *  - `run`    plays the main thread: it opens the store with the 'search' role, runs FreshnessCoordinator.reconcileFolder
 *             over the whole corpus (a few new and changed files) while a child process plays the indexing worker
 *             (writes + compaction checkpoints through the same functions the worker uses) and records the event-loop
 *             delay, the WAL size, and the lock errors that reached the caller.
 */
import { spawn } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  statSync,
  copyFileSync,
  writeFileSync,
  readFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const ROOT = resolve(process.env.GO_ROOT ?? join(import.meta.dirname, '..', '..', '..', '..'))
const DM = join(ROOT, 'apps', 'shell', 'src', 'main', 'document-memory')

async function load<T = any>(rel: string): Promise<T> {
  return (await import(pathToFileURL(join(DM, rel)).href)) as T
}

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? Number(process.argv[i + 1]) : fallback
}

const mb = (n: number): number => Math.round((n / 1024 / 1024) * 10) / 10
const size = (p: string): number => (existsSync(p) ? statSync(p).size : 0)

const CORPUS_ROOT_NAME = 'corpus'
function docPath(corpus: string, i: number): string {
  return join(corpus, `dir${i % 400}`, `file${i}.docx`)
}

async function build(dir: string): Promise<void> {
  const docs = arg('docs', 150_000)
  const ballastMb = arg('ballast-mb', 1200)
  const walMb = arg('wal-mb', 800)
  mkdirSync(dir, { recursive: true })
  const dbPath = join(dir, 'document-memory.db')
  for (const ext of ['', '-wal', '-shm']) rmSync(dbPath + ext, { force: true })
  const corpus = join(dir, CORPUS_ROOT_NAME)
  mkdirSync(corpus, { recursive: true })

  const { DocumentMemoryStore } = await load('store')
  const { syncProjectionInsert } = await load('name-search-projection')
  const store = new DocumentMemoryStore(dbPath, { role: 'worker' })
  const db: DatabaseSync = store.rawDb
  db.exec('PRAGMA wal_autocheckpoint = 0')
  const t0 = performance.now()
  const insert = db.prepare(
    `INSERT INTO documents(path, name, status, mtime_ms, size_bytes, hash, last_opened_at, priority_at, chunk_counted)
     VALUES (?, ?, 'ready', ?, ?, ?, 0, ?, 1)`,
  )
  const idOf = db.prepare('SELECT id FROM documents WHERE path = ?')
  for (let from = 0; from < docs; from += 5_000) {
    db.exec('BEGIN IMMEDIATE')
    for (let i = from; i < Math.min(docs, from + 5_000); i++) {
      const p = docPath(corpus, i)
      const name = `file${i}.docx`
      insert.run(p, name, 1_000 + i, 2_000 + (i % 977), `h${i}`, 1_000 + i)
      const row = idOf.get(p) as { id: number }
      syncProjectionInsert(db, { id: row.id, path: p, name })
    }
    db.exec('COMMIT')
  }
  console.log(`documents: ${docs} in ${Math.round(performance.now() - t0)} ms`)

  db.exec('CREATE TABLE IF NOT EXISTS bench_ballast(id INTEGER PRIMARY KEY, payload BLOB NOT NULL)')
  const rows = Math.ceil((ballastMb * 1024 * 1024) / 8_000)
  for (let from = 0; from < rows; from += 20_000) {
    const n = Math.min(20_000, rows - from)
    db.exec(
      `INSERT INTO bench_ballast(payload) WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < ${n}) SELECT randomblob(8000) FROM c`,
    )
  }
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  console.log(`database: ${mb(size(dbPath))} MB`)

  // The unmerged log: nobody checkpoints (autocheckpoint 0, as on the main thread) and the process dies without
  // closing the database, so the log is left on disk exactly as a crashed or killed session leaves it.
  const target = walMb * 1024 * 1024
  const total = Math.max(1, rows)
  let from = 1
  while (size(`${dbPath}-wal`) < target) {
    db.exec(
      `UPDATE bench_ballast SET payload = randomblob(8000) WHERE id >= ${from} AND id < ${from + 5_000}`,
    )
    from = from + 5_000 > total ? 1 : from + 5_000
  }
  console.log(`wal: ${mb(size(`${dbPath}-wal`))} MB, database: ${mb(size(dbPath))} MB`)
  writeFileSync(join(dir, 'build.json'), JSON.stringify({ docs, ballastMb, walMb }))
  // Keep the connection open and end the process abruptly: no close, no checkpoint.
  process.kill(process.pid, 'SIGKILL')
  process.exit(0)
}

async function worker(dbPath: string): Promise<void> {
  const { DocumentMemoryStore } = await load('store')
  const { compactAfterRetentionBatch } = await load('runtime/retention-compaction')
  let wal: any = null
  try {
    wal = await load('storage/wal')
  } catch {
    // the checkout predates the WAL maintenance module
  }
  const store = new DocumentMemoryStore(dbPath, { role: 'worker' })
  const db: DatabaseSync = store.rawDb
  const logPath = join(resolve(dbPath, '..'), 'worker.log')
  const log = (line: string): void => appendFileSync(logPath, `${Date.now()} ${line}\n`)
  let from = 1
  let lastWalRun = 0
  const started = Date.now()
  // A reader that keeps an old snapshot for a long time, the way the dashboard / issue readers and paged scans of the
  // app do: a checkpoint that wants the whole log (TRUNCATE) has to wait for it, holding the write lock meanwhile.
  const readerDb = new DatabaseSync(dbPath, { readOnly: true })
  void (async () => {
    for (;;) {
      readerDb.exec('BEGIN')
      readerDb.prepare('SELECT count(*) AS n FROM documents').get()
      await new Promise((r) => setTimeout(r, Number(process.env.BENCH_READER_HOLD_MS ?? 12_000)))
      readerDb.exec('COMMIT')
      await new Promise((r) => setTimeout(r, Number(process.env.BENCH_READER_GAP_MS ?? 1_000)))
    }
  })()
  for (;;) {
    // 1. the write bursts of maintenance (GC, FTS merge, junk purge...): one short transaction
    try {
      db.exec('BEGIN IMMEDIATE')
      db.exec(
        `UPDATE bench_ballast SET payload = randomblob(8000) WHERE id >= ${from} AND id < ${from + 300}`,
      )
      db.exec('COMMIT')
      from += 300
    } catch {
      try {
        db.exec('ROLLBACK')
      } catch {
        // none open
      }
    }
    // 2. compaction after a retention batch: checkpoints the log (BENCH_COMPACT=0: not at all, the periodic maintenance does it)
    try {
      if (process.env.BENCH_COMPACT === '0') throw new Error('skipped')
      const began = Date.now()
      const out = compactAfterRetentionBatch(db)
      log(`compactAfterRetentionBatch ${Date.now() - began} ms walTruncated=${out.walTruncated}`)
    } catch {
      // never fatal
    }
    // 3. the periodic maintenance step of the fixed code
    if (
      wal?.runWalMaintenance &&
      Date.now() - lastWalRun >= Number(process.env.BENCH_WAL_EVERY_MS ?? 0) &&
      (await wal.walFileBytes(dbPath)) >= wal.WAL_CHECKPOINT_THRESHOLD_BYTES
    ) {
      lastWalRun = Date.now()
      const report = await wal.runWalMaintenance(db, dbPath, { truncate: true })
      log(`runWalMaintenance ${JSON.stringify(report)}`)
    }
    await new Promise((r) => setTimeout(r, 1_000))
    if (Date.now() - started > 10 * 60_000) process.exit(0)
  }
}

interface Stats {
  tree: string
  reader: string
  seconds: number
  reconcileMs: number | null
  passes: number[]
  reconcileError: string | null
  lockErrors: number
  writes: { done: number; failed: number; p50Ms: number; maxMs: number }
  unhandledRejections: number
  eventLoop: { maxMs: number; p50Ms: number; p99Ms: number; over200ms: number; over1000ms: number }
  walMaxMb: number
  walEndMb: number
  dbMb: number
  stallsMs: number[]
  traced?: Record<string, { n: number; total: number; max: number }>
}

async function run(dir: string): Promise<void> {
  const seconds = arg('seconds', 40)
  const newFiles = arg('new', 3_000)
  const changed = arg('changed', 3_000)
  const build = JSON.parse(readFileSync(join(dir, 'build.json'), 'utf8')) as { docs: number }
  const src = join(dir, 'document-memory.db')
  const work = join(dir, `run-${process.pid}`)
  mkdirSync(work, { recursive: true })
  const dbPath = join(work, 'document-memory.db')
  // a copy per run, taken with its WAL: both trees start from the same bytes
  copyFileSync(src, dbPath)
  if (existsSync(`${src}-wal`)) copyFileSync(`${src}-wal`, `${dbPath}-wal`)
  const corpus = join(dir, CORPUS_ROOT_NAME)

  let unhandled = 0
  process.on('unhandledRejection', () => {
    unhandled++
  })

  const { DocumentMemoryStore } = await load('store')
  const { FreshnessCoordinator } = await load('runtime/freshness-coordinator')
  const store = new DocumentMemoryStore(dbPath, { role: 'search' })

  // the worker stand-in (same checkout), a separate process like the real indexing worker
  const tsx = join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx')
  const child = spawn(tsx, [join(import.meta.dirname, 'bench.mts'), 'worker', dbPath], {
    env: { ...process.env, GO_ROOT: ROOT },
    stdio: 'ignore',
    shell: process.platform === 'win32',
    windowsHide: true,
  })
  await new Promise((r) => setTimeout(r, 4_000)) // let the worker open the database and start its cycle

  // optional: time the store calls the reconcile makes (BENCH_TRACE=1), to see which synchronous step holds the loop
  const traced: Record<string, { n: number; total: number; max: number }> = {}
  if (process.env.BENCH_TRACE) {
    for (const name of [
      'documentsUnderPage',
      'documentByPath',
      'enrollDiscoveredResult',
      'move',
      'tombstoneSliced',
    ]) {
      const orig = (store as any)[name].bind(store)
      ;(store as any)[name] = (...a: unknown[]) => {
        const t = performance.now()
        try {
          return orig(...a)
        } finally {
          const d = performance.now() - t
          const r = (traced[name] ??= { n: 0, total: 0, max: 0 })
          r.n++
          r.total += d
          r.max = Math.max(r.max, d)
        }
      }
    }
  }
  let deadline = Number.POSITIVE_INFINITY
  let walModule: any = null
  try {
    walModule = await load('storage/wal')
  } catch {
    // the checkout predates the WAL maintenance module
  }
  const coord = new FreshnessCoordinator({
    store,
    isStopped: () => performance.now() > deadline,
    isEnabled: () => true,
    ...(walModule?.WalPressure ? { walPressure: new walModule.WalPressure(dbPath) } : {}),
  })
  // the policy of each checkout for a write step of the main thread: the fixed code retries asynchronously
  let busyModule: any = null
  try {
    busyModule = await load('storage/busy')
  } catch {
    // the checkout predates the asynchronous retry
  }
  const writeStep = async <T,>(fn: () => T): Promise<T> =>
    busyModule ? busyModule.retryBusy(fn) : fn()
  // every pass finds `changed` modified and `newFiles` new files, so the main thread keeps writing during the run
  // (built in slices: the harness' own bookkeeping must not look like a stall of the code under test)
  const basePaths: string[] = []
  for (let i = 0; i < build.docs; i++) basePaths.push(docPath(corpus, i))
  const listing = async (
    pass: number,
  ): Promise<Map<string, { mtimeMs: number; sizeBytes: number }>> => {
    const files = new Map<string, { mtimeMs: number; sizeBytes: number }>()
    for (let i = 0; i < build.docs; i++) {
      files.set(basePaths[i]!, {
        mtimeMs: 1_000 + i + (i < changed ? 7 + pass : 0),
        sizeBytes: 2_000 + (i % 977),
      })
      if (i % 5_000 === 0) await new Promise((r) => setImmediate(r))
    }
    for (let i = 0; i < newFiles; i++)
      files.set(join(corpus, 'new', `n${pass}_${i}.docx`), {
        mtimeMs: 5_000 + i,
        sizeBytes: 123_456 + i,
      })
    return files
  }

  const h = monitorEventLoopDelay({ resolution: 1 })
  const stalls: number[] = []
  const stallLog: string[] = []
  let last = performance.now()
  const probe = setInterval(() => {
    const now = performance.now()
    const late = now - last - 10
    if (late > 100) {
      stalls.push(Math.round(late))
      stallLog.push(`${Date.now()} +${Math.round(late)}ms`)
    }
    last = now
  }, 10)
  h.enable()
  let walMax = 0
  const walTimer = setInterval(() => {
    walMax = Math.max(walMax, size(`${dbPath}-wal`))
  }, 250)

  let lockErrors = 0
  let reconcileError: string | null = null
  let reconcileMs: number | null = null
  const t0 = performance.now()
  deadline = t0 + seconds * 1_000
  // other main-thread writers (extraction results, status rows, discoveries): one small write every 50 ms
  const trickleMs: number[] = []
  let trickleFailed = 0
  let trickling = true
  const trickle = (async () => {
    for (let i = 0; trickling; i++) {
      const began = performance.now()
      try {
        await writeStep(() =>
          coord.indexDiscoveredFile(join(corpus, 'trickle', `t${i}.docx`), {
            mtimeMs: 9_000 + i,
            sizeBytes: 77_000 + i,
          }),
        )
        trickleMs.push(Math.round(performance.now() - began))
      } catch {
        trickleFailed++
      }
      await new Promise((r) => setTimeout(r, 50))
    }
  })()
  // reconcile passes repeat until the time is up, the way the watcher asks again (6 h timer, dirty roots)
  let passNo = 0
  const passTimes: number[] = []
  while (performance.now() - t0 < seconds * 1_000) {
    const pass = performance.now()
    const files = await listing(passNo++)
    try {
      await coord.reconcileFolder(corpus, files)
      reconcileMs = Math.round(performance.now() - pass)
      passTimes.push(reconcileMs)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/locked|busy/i.test(message)) lockErrors++
      reconcileError = message
      await new Promise((r) => setTimeout(r, 1_000))
    }
    // new/changed files are re-enrolled on every pass (they stay "changed" in the synthetic list)
    await new Promise((r) => setTimeout(r, 200))
  }
  trickling = false
  await trickle
  h.disable()
  clearInterval(probe)
  clearInterval(walTimer)
  trickleMs.sort((a, b) => a - b)
  const ms = (n: number): number => Math.round((n / 1e6) * 10) / 10
  const stats: Stats = {
    tree: ROOT,
    reader: `${process.env.BENCH_READER_HOLD_MS ?? 12_000} ms snapshot / ${process.env.BENCH_READER_GAP_MS ?? 1_000} ms pause`,
    seconds,
    reconcileMs,
    passes: passTimes,
    reconcileError,
    lockErrors,
    writes: {
      done: trickleMs.length,
      failed: trickleFailed,
      p50Ms: trickleMs[Math.floor(trickleMs.length / 2)] ?? 0,
      maxMs: trickleMs[trickleMs.length - 1] ?? 0,
    },
    unhandledRejections: unhandled,
    eventLoop: {
      maxMs: ms(h.max),
      p50Ms: ms(h.percentile(50)),
      p99Ms: ms(h.percentile(99)),
      over200ms: stalls.filter((s) => s > 200).length,
      over1000ms: stalls.filter((s) => s > 1_000).length,
    },
    walMaxMb: mb(walMax),
    walEndMb: mb(size(`${dbPath}-wal`)),
    dbMb: mb(size(dbPath)),
    stallsMs: stalls.sort((a, b) => b - a).slice(0, 12),
    ...(process.env.BENCH_TRACE ? { traced } : {}),
  }
  try {
    store.close()
  } catch {
    // ignore
  }
  console.log(JSON.stringify(stats, null, 2))
  if (process.env.BENCH_TRACE) {
    try {
      const workerLog = readFileSync(join(work, 'worker.log'), 'utf8')
      writeFileSync(join(dir, 'last-worker.log'), workerLog)
      writeFileSync(join(dir, 'last-stalls.log'), stallLog.join('\n'))
    } catch {
      // no log
    }
  }
  if (process.platform === 'win32' && child.pid)
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  else child.kill()
  await new Promise((r) => setTimeout(r, 2_000))
  try {
    rmSync(work, { recursive: true, force: true })
  } catch {
    // a leftover copy is harmless; the next run uses its own directory
  }
  process.exit(0)
}

const [cmd, target] = process.argv.slice(2)
if (cmd === 'build' && target) await build(resolve(target))
else if (cmd === 'run' && target) await run(resolve(target))
else if (cmd === 'worker' && target) await worker(resolve(target))
else console.error('usage: bench.ts build|run <dir> | worker <dbPath>')
