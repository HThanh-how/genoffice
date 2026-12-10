/**
 * Which Antigravity (`agy`) model to use, decided from the list the installed CLI really offers
 * (`agy models`) instead of from ids written into the code. Pure and browser-safe (no Node imports).
 *
 * The CLI changes its catalog without notice: the 3.x Gemini Flash/Pro and Claude 4.x ids are gone
 * and the current list (checked 2026-12-10) is
 *   gemini-4-{neon,carbon,hydrogen}-<effort>, gemini-pro-orchestrator[-neon|-argon],
 *   claude-{opus,sonnet}-5-5-<effort>.
 * So nothing here assumes an id exists: every pick is made from the list, and an id that is not in
 * the list is never returned.
 *
 * Weight classes. The user chose `gemini-4-hydrogen-high` as the everyday model and described
 * Hydrogen as the lightest of the three Gemini 4 lines. The CLI's own listing carries no price or
 * quota text, so "Hydrogen is lightest, then Carbon, then Neon" is that stated order, not something
 * measured here; it only decides which model is tried first when the preferred one is missing.
 */

export type AgyModelRole =
  /** interactive chat, opening-card and file-name generation, structured turns */
  | 'chat'
  /** scanned-PDF reading, run in bulk in the background */
  | 'ocr'
  /** media analysis, image understanding, web-search helpers */
  | 'background'

export type AgyEffortLevel = 'low' | 'medium' | 'high' | 'xhigh'

/** Effort levels from least to most reasoning; the position is what "nearest effort" measures. */
const EFFORT_ORDER: readonly AgyEffortLevel[] = ['low', 'medium', 'high', 'xhigh']

/** The Gemini 4 lines, lightest first (the user-stated order, see the header). */
export const AGY_GEMINI4_LINES = ['hydrogen', 'carbon', 'neon'] as const
export type AgyGemini4Line = (typeof AGY_GEMINI4_LINES)[number]

/** What each role asks for first. The effort is part of the id, so this is where it is chosen. */
export const AGY_ROLE_TARGET: Readonly<
  Record<AgyModelRole, { line: AgyGemini4Line; effort: AgyEffortLevel }>
> = {
  chat: { line: 'hydrogen', effort: 'high' },
  // Bulk transcription gains nothing from long reasoning (measured on Gemini 3.8 Flash: the same
  // accuracy at every level, only more time and quota), so the background roles ask for Low.
  ocr: { line: 'hydrogen', effort: 'low' },
  background: { line: 'hydrogen', effort: 'low' },
}

/** The id each role asks for first; used as a seed when the catalog has not been read yet. */
export function agyPreferredModel(role: AgyModelRole): string {
  const target = AGY_ROLE_TARGET[role]
  return `gemini-4-${target.line}-${target.effort}`
}

/** The last 3.x defaults, still preferred on an old CLI that has no Gemini 4 at all. */
const LEGACY_DEFAULT: Readonly<Record<AgyModelRole, string>> = {
  chat: 'gemini-3.8-flash-high',
  ocr: 'gemini-3.8-flash-low',
  background: 'gemini-3.8-flash-low',
}

export type AgyModelFamily = 'gemini' | 'claude' | 'gpt' | 'other'

export interface ParsedAgyModel {
  id: string
  family: AgyModelFamily
  /** `hydrogen` | `carbon` | `neon` (Gemini 4), `orchestrator`, `flash` | `pro` (retired 3.x) */
  line?: string
  /** the effort baked into the id, when it has one */
  effort?: AgyEffortLevel
  /** `opus` | `sonnet` | `haiku` for Claude ids */
  claudeName?: string
  /** an id of a model generation the CLI no longer serves (Gemini 2/3 and unversioned aliases, Claude <= 4) */
  retired: boolean
}

const EFFORT_SUFFIX = /-(low|medium|high|xhigh)$/

/** Read the family, line and effort out of an id. Never throws; unknown ids come back as `other`. */
export function parseAgyModelId(rawId: string): ParsedAgyModel {
  const id = (rawId ?? '').trim()
  const lower = id.toLowerCase()
  const effortMatch = EFFORT_SUFFIX.exec(lower)
  const effort = effortMatch ? (effortMatch[1] as AgyEffortLevel) : undefined
  const base = effortMatch ? lower.slice(0, effortMatch.index) : lower
  const withEffort = (value: Omit<ParsedAgyModel, 'id' | 'effort'>): ParsedAgyModel => ({
    id,
    ...value,
    ...(effort ? { effort } : {}),
  })
  let match: RegExpExecArray | null
  if ((match = /^gemini-4-([a-z]+)$/.exec(base)))
    return withEffort({ family: 'gemini', line: match[1]!, retired: false })
  if (/^gemini-pro-orchestrator(?:-[a-z]+)?$/.test(lower))
    // `-neon`/`-argon` name the orchestrator variant, they are not an effort: the id has none
    return { id, family: 'gemini', line: 'orchestrator', retired: false }
  // gemini-3.8-flash-high, gemini-3-pro-low, and the unversioned aliases gemini-flash-high / gemini-pro-low
  if ((match = /^gemini-(?:\d+(?:\.\d+)?-)?(flash|pro)(?:-.*)?$/.exec(base)))
    return withEffort({ family: 'gemini', line: match[1]!, retired: true })
  if (lower.startsWith('gemini-')) return withEffort({ family: 'gemini', retired: false })
  if ((match = /^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d+))?(?:-.*)?$/.exec(base))) {
    const major = Number(match[2])
    const minor = match[3] === undefined ? 0 : Number(match[3])
    // 5.5 is what the CLI lists now; anything older is a retired generation
    return withEffort({
      family: 'claude',
      claudeName: match[1]!,
      retired: major < 5 || (major === 5 && minor < 5),
    })
  }
  if (lower.startsWith('claude-')) return withEffort({ family: 'claude', retired: false })
  if (lower.startsWith('gpt-')) return withEffort({ family: 'gpt', retired: false })
  return withEffort({ family: 'other', retired: false })
}

function effortIndex(effort: AgyEffortLevel | undefined): number {
  return effort ? EFFORT_ORDER.indexOf(effort) : -1
}

/**
 * The ids of one Gemini 4 line, nearest effort to `target` first; on equal distance the cheaper
 * (lower) effort wins. Only ids that are really in `available`.
 */
function lineByNearestEffort(
  available: readonly string[],
  line: string,
  target: AgyEffortLevel,
): string[] {
  const goal = effortIndex(target)
  return available
    .map((id) => parseAgyModelId(id))
    .filter((m) => m.family === 'gemini' && m.line === line && !m.retired && m.effort)
    .sort(
      (a, b) =>
        Math.abs(effortIndex(a.effort) - goal) - Math.abs(effortIndex(b.effort) - goal) ||
        effortIndex(a.effort) - effortIndex(b.effort),
    )
    .map((m) => m.id)
}

export type AgyPickSource =
  /** exactly the role's preferred id */
  | 'preferred'
  /** the preferred line, another effort */
  | 'same-line'
  /** another Gemini 4 line (next lightest first) */
  | 'other-line'
  /** the last 3.x default, on a CLI that has no Gemini 4 */
  | 'legacy-default'
  /** the first suitable Gemini model in the catalog */
  | 'first-listed'

export interface AgyModelPick {
  model: string
  source: AgyPickSource
}

function cleanList(available: readonly string[] | undefined): string[] {
  const out: string[] = []
  if (!Array.isArray(available)) return out
  for (const raw of available) {
    const id = typeof raw === 'string' ? raw.trim() : ''
    if (id && !out.includes(id)) out.push(id)
  }
  return out
}

/**
 * The model a role should use, chosen from what the CLI offers. Order:
 *  1. the role's preferred id (`gemini-4-hydrogen-high` for chat, `gemini-4-hydrogen-low` for OCR
 *     and background work);
 *  2. the same line at the nearest other effort;
 *  3. the next Gemini 4 lines, lightest first (Hydrogen, Carbon, Neon), nearest effort first;
 *  4. the last 3.x default, when an old CLI still lists it;
 *  5. the first Gemini model the catalog lists (orchestrators only when nothing else is there).
 * Claude and GPT models are never picked automatically: they draw on a different, tighter quota
 * and stay off until the person turns them on. An empty or unusable list yields undefined: the
 * caller reports that, it never invents an id.
 */
export function pickAgyModel(
  role: AgyModelRole,
  available: readonly string[] | undefined,
): AgyModelPick | undefined {
  const list = cleanList(available)
  if (list.length === 0) return undefined
  const target = AGY_ROLE_TARGET[role]
  const preferred = agyPreferredModel(role)
  if (list.includes(preferred)) return { model: preferred, source: 'preferred' }
  const sameLine = lineByNearestEffort(list, target.line, target.effort)[0]
  if (sameLine) return { model: sameLine, source: 'same-line' }
  for (const line of AGY_GEMINI4_LINES) {
    if (line === target.line) continue
    const found = lineByNearestEffort(list, line, target.effort)[0]
    if (found) return { model: found, source: 'other-line' }
  }
  const legacy = LEGACY_DEFAULT[role]
  if (list.includes(legacy)) return { model: legacy, source: 'legacy-default' }
  const gemini = list.filter((id) => parseAgyModelId(id).family === 'gemini')
  const first =
    gemini.find((id) => parseAgyModelId(id).line !== 'orchestrator') ??
    gemini.find((id) => parseAgyModelId(id).line === 'orchestrator')
  return first ? { model: first, source: 'first-listed' } : undefined
}

// ---------------------------------------------------------------------------
// Retired ids: mapping to the nearest model the CLI offers now
// ---------------------------------------------------------------------------

/**
 * The model a retired id stands for in the current catalog, or undefined when the id needs no
 * change. Only an id of a retired generation is ever mapped, and only to a model the catalog
 * really lists:
 *  - Gemini 3.x Flash (or the unversioned `gemini-flash-*`) -> Gemini 4 Hydrogen, same effort;
 *  - Gemini 3.x Pro -> Gemini 4 Carbon, same effort (nearest when that effort does not exist);
 *  - Claude Sonnet/Opus 4.x -> the same name at 5.5; an id without an effort gets Medium.
 * An id the catalog still lists, a current id, an unknown id and an empty catalog all stay as they
 * are: a person's valid choice is never rewritten.
 */
export function migrateAgyModelId(
  id: string,
  available: readonly string[] | undefined,
): string | undefined {
  const list = cleanList(available)
  const wanted = (id ?? '').trim()
  if (!wanted || list.length === 0 || list.includes(wanted)) return undefined
  const parsed = parseAgyModelId(wanted)
  if (!parsed.retired) return undefined
  if (parsed.family === 'gemini' && (parsed.line === 'flash' || parsed.line === 'pro')) {
    const targetLine: AgyGemini4Line = parsed.line === 'flash' ? 'hydrogen' : 'carbon'
    return lineByNearestEffort(list, targetLine, parsed.effort ?? 'medium')[0]
  }
  if (parsed.family === 'claude' && parsed.claudeName) {
    const name = parsed.claudeName
    const goal = effortIndex(parsed.effort ?? 'medium')
    return list
      .map((candidate) => ({ candidate, parsed: parseAgyModelId(candidate) }))
      .filter(
        (c) =>
          c.parsed.family === 'claude' &&
          c.parsed.claudeName === name &&
          !c.parsed.retired &&
          c.parsed.effort,
      )
      .sort(
        (a, b) =>
          Math.abs(effortIndex(a.parsed.effort) - goal) -
            Math.abs(effortIndex(b.parsed.effort) - goal) ||
          effortIndex(a.parsed.effort) - effortIndex(b.parsed.effort),
      )[0]?.candidate
  }
  return undefined
}

/** True when `id` is of a model generation the CLI no longer serves. */
export function isRetiredAgyModelId(id: string): boolean {
  return parseAgyModelId(id).retired
}

export interface MigratedModelList {
  models: string[]
  changed: boolean
  /** every `from -> to` that was applied, for the log line */
  moves: Array<{ from: string; to: string }>
}

/**
 * An enabled-models list with its retired ids mapped (see {@link migrateAgyModelId}). Ids that are
 * valid or unknown stay in place, a mapped id that is already in the list is not added twice.
 */
export function migrateAgyModelList(
  ids: readonly string[],
  available: readonly string[] | undefined,
): MigratedModelList {
  const models: string[] = []
  const moves: Array<{ from: string; to: string }> = []
  for (const id of ids) {
    const target = migrateAgyModelId(id, available)
    const next = target ?? id
    if (target) moves.push({ from: id, to: target })
    if (!models.includes(next)) models.push(next)
  }
  return {
    models,
    changed: moves.length > 0 || models.length !== ids.length,
    moves,
  }
}
