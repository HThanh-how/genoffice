import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DocumentMemoryStore } from '../src/main/document-memory/store'

/**
 * Keyset pages over `documents` must be a range scan of the rowid. Left to the planner they used the (excluded) index
 * and sorted every live row for every page: 150k documents = ~250 ms of synchronous work on the main thread per page,
 * and a reconcile asks for a page per 500 files (quadratic: 55 s of main-thread time for one pass).
 */
describe('keyset pages over documents', () => {
  let dir: string
  let store: DocumentMemoryStore
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'genoffice-plans-'))
    store = new DocumentMemoryStore(join(dir, 'document-memory.db'), { role: 'search' })
  })
  afterEach(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const plan = (sql: string, ...args: unknown[]): string =>
    (
      store.rawDb.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(args as never[])) as Array<{
        detail: string
      }>
    )
      .map((r) => r.detail)
      .join(' | ')

  it('PLAN-01: documentsUnderPage reads a range of the rowid, with no sort of the whole table', () => {
    const root = join(dir, 'root')
    for (let i = 0; i < 700; i++)
      store.enrollDiscoveredResult(join(root, `d${i % 9}`, `f${i}.docx`), 1, 2)
    // another root in between: pages must still be complete and in id order
    for (let i = 0; i < 40; i++)
      store.enrollDiscoveredResult(join(dir, 'other', `o${i}.docx`), 1, 2)

    const seen: number[] = []
    for (let after = 0; ;) {
      const page = store.documentsUnderPage(root, after, 500)
      if (!page.length) break
      seen.push(...page.map((d) => d.id))
      after = page[page.length - 1]!.id
    }
    expect(seen).toHaveLength(700)
    expect([...seen].sort((a, b) => a - b)).toEqual(seen)

    const detail = plan(
      `SELECT id, path FROM documents NOT INDEXED WHERE excluded = 0 AND id > ? AND (path = ? OR substr(path, 1, length(?)) = ?) ORDER BY id LIMIT ?`,
      0,
      root,
      root + '\\',
      root + '\\',
      500,
    )
    expect(detail).toContain('INTEGER PRIMARY KEY')
    expect(detail).not.toContain('TEMP B-TREE')
  })

  it('PLAN-02: the name-projection backfill batches are rowid range scans too (they run on the main thread)', () => {
    const batch = plan(
      'SELECT d.id, d.name, d.path FROM documents d NOT INDEXED WHERE d.excluded = 0 AND d.id > ? ORDER BY d.id ASC LIMIT ?',
      0,
      100,
    )
    expect(batch).not.toContain('TEMP B-TREE')
    const steady = plan(
      'SELECT d.id, d.name, d.path FROM documents d NOT INDEXED LEFT JOIN document_name_projection p ON p.document_id = d.id WHERE d.excluded = 0 AND p.document_id IS NULL AND d.id > ? ORDER BY d.id ASC LIMIT ?',
      0,
      100,
    )
    expect(steady).not.toContain('TEMP B-TREE')
  })

  it('PLAN-03: the statements the application really runs carry the hint (a source check, so a refactor cannot drop it)', async () => {
    const { readFileSync } = await import('node:fs')
    const root = join(__dirname, '..', 'src', 'main', 'document-memory')
    const repo = readFileSync(
      join(root, 'storage', 'repositories', 'document-repository.ts'),
      'utf8',
    )
    expect(repo).toMatch(/FROM documents NOT INDEXED WHERE excluded = 0 AND id > \?/)
    const projection = readFileSync(join(root, 'name-search-projection.ts'), 'utf8')
    expect(projection.match(/FROM documents d NOT INDEXED/g)?.length).toBeGreaterThanOrEqual(2)
  })
})
