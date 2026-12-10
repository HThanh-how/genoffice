import { copyFileSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
const data = resolve(process.argv[2]!)
const work = join(data, `plan-${process.pid}`)
mkdirSync(work, { recursive: true })
const dbPath = join(work, 'd.db')
copyFileSync(join(data, 'document-memory.db'), dbPath)
const db = new DatabaseSync(dbPath)
db.exec('PRAGMA busy_timeout=1000')
const root = join(data, 'corpus')
const prefix = root + '\\'
const sql = `SELECT id, path, name, status, mtime_ms, size_bytes, hash, error, truncated, truncated_reason, content_evicted
 FROM documents WHERE excluded = 0 AND id > ? AND (path = ? OR substr(path, 1, length(?)) = ?) ORDER BY id LIMIT ?`
console.log(
  db
    .prepare('EXPLAIN QUERY PLAN ' + sql)
    .all(0, root, prefix, prefix, 500)
    .map((r: any) => r.detail),
)
let after = 0
const times: number[] = []
for (let i = 0; i < 20; i++) {
  const t = performance.now()
  const rows = db.prepare(sql).all(after, root, prefix, prefix, 500) as any[]
  times.push(Math.round(performance.now() - t))
  after = rows[rows.length - 1].id
}
console.log('plain connection, no wal (db copy only): page ms', times.join(','))
console.log(
  'page_count',
  (db.prepare('PRAGMA page_count').get() as any).page_count,
  'doc rows',
  (db.prepare('SELECT count(*) n FROM documents').get() as any).n,
)
const t2 = performance.now()
db.prepare('SELECT count(*) FROM documents WHERE excluded=0').get()
console.log('count ms', Math.round(performance.now() - t2))
db.close()
rmSync(work, { recursive: true, force: true })
