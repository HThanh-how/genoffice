// Times a paged read of `documents` (what a reconcile does) with the log unmerged, after PASSIVE, and after TRUNCATE.
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const ROOT = resolve(process.env.GO_ROOT!)
const DM = join(ROOT, 'apps', 'shell', 'src', 'main', 'document-memory')
const { DocumentMemoryStore } = await import(pathToFileURL(join(DM, 'store')).href)
const data = resolve(process.argv[2]!)
const work = join(data, `probe-${process.pid}`)
mkdirSync(work, { recursive: true })
const dbPath = join(work, 'document-memory.db')
copyFileSync(join(data, 'document-memory.db'), dbPath)
if (existsSync(join(data, 'document-memory.db-wal')))
  copyFileSync(join(data, 'document-memory.db-wal'), `${dbPath}-wal`)
const store = new DocumentMemoryStore(dbPath, { role: 'search' })
const db = store.rawDb
const root = join(data, 'corpus')
function pages(n: number): number[] {
  const out: number[] = []
  let after = 0
  for (let i = 0; i < n; i++) {
    const t = performance.now()
    const page = store.documentsUnderPage(root, after, 500)
    out.push(Math.round(performance.now() - t))
    after = page[page.length - 1]!.id
  }
  return out
}
const avg = (a: number[]) => Math.round(a.reduce((x, y) => x + y, 0) / a.length)
const walMb = () =>
  Math.round((existsSync(`${dbPath}-wal`) ? statSync(`${dbPath}-wal`).size : 0) / 1048576)
const a = pages(40)
console.log(`log ${walMb()} MB unmerged: page read avg ${avg(a)} ms, max ${Math.max(...a)} ms`)
const t = performance.now()
const r = db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get()
console.log(`PASSIVE ${Math.round(performance.now() - t)} ms`, JSON.stringify(r))
const b = pages(40)
console.log(
  `after PASSIVE (log file ${walMb()} MB): page read avg ${avg(b)} ms, max ${Math.max(...b)} ms`,
)
db.close?.()
rmSync(work, { recursive: true, force: true })
