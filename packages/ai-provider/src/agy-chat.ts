import type { AgyActivity } from './agy-activity'
import { agyPreferredModel, parseAgyModelId, pickAgyModel } from './agy-models'

/**
 * Pure helpers for the Antigravity (`agy`) chat model chooser: which models exist, which the user
 * lets appear in the chat box, and how their quota cost compares. Browser-safe (no Node imports).
 *
 * History of the cost table (models that no longer exist, kept because those rows are real
 * measurements): the same six-page OCR call (about 75k tokens) used this share of the 5-hour quota
 * on average: gemini-3.8-flash-low 0.45%, 3.7-flash-low 0.48%, 3.8-flash-medium 1.0%,
 * 3.1-pro-low 1.2%, 3.8-flash-high 1.5%, 3.1-pro-high 2.1%, claude-sonnet-4-6 4.5%. Accuracy on
 * that task was the same for all Gemini Flash levels, so extra reasoning only costs time and quota.
 * The Gemini 4 and Claude 5.5 rows below have NOT been measured (see COSTS).
 */

/**
 * The chat model a fresh installation starts with, when the installed CLI can serve it: Gemini 4
 * Hydrogen at High effort (the user's choice, 2026-12-10). It is a preference, not a promise: the
 * model actually used is picked from the CLI's own list (see pickAgyModel in agy-models.ts).
 */
export const AGY_CHAT_DEFAULT_MODEL = agyPreferredModel('chat')

/**
 * The list used only when the installed CLI's model catalog cannot be read at all. It is a seed
 * that keeps the chat box usable offline, not a claim that these models are installed: callers
 * that show it also report the catalog error.
 */
export const AGY_CHAT_DEFAULT_ENABLED: readonly string[] = [AGY_CHAT_DEFAULT_MODEL]

/** What `agy models` answered: the ids it reported, or `error` when it could not be read. */
export interface ChatCatalog {
  models?: readonly string[]
  error?: string
}

/**
 * Every Gemini model the installed CLI reported, in catalog order, without duplicates. Claude,
 * GPT and anything else stay off until the person turns them on. An empty or failed catalog
 * yields nothing: it is not evidence that any model exists.
 */
export function defaultEnabledChatModels(catalogModels?: readonly string[]): string[] {
  if (!Array.isArray(catalogModels)) return []
  const out: string[] = []
  for (const raw of catalogModels) {
    const id = typeof raw === 'string' ? raw.trim() : ''
    if (!/^gemini-/i.test(id) || out.includes(id)) continue
    out.push(id)
  }
  return out
}

/** Ids in catalog order, without duplicates; identity is never rewritten. */
export function dedupeModelIds(models: readonly string[]): string[] {
  const out: string[] = []
  for (const raw of models) {
    const id = typeof raw === 'string' ? raw.trim() : ''
    if (id && !out.includes(id)) out.push(id)
  }
  return out
}

/** A stored model id, or undefined when nothing was persisted for it. */
export function normalizeChatModel(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

/**
 * The model a first run should use, decided only from what the CLI actually reported: the chat
 * default (Hydrogen High) when it is there, otherwise the nearest model by the order documented on
 * pickAgyModel, otherwise nothing. A failed or empty catalog is not evidence that any model
 * exists, so it answers undefined rather than inventing one.
 */
export function firstRunChatModel(catalog: ChatCatalog): string | undefined {
  if (typeof catalog?.error === 'string' && catalog.error.trim()) return undefined
  if (!Array.isArray(catalog?.models)) return undefined
  return pickAgyModel('chat', catalog.models)?.model
}

/**
 * The model a chat turn really uses.
 *  - a persisted selection is the person's choice and is kept as-is, even when the CLI no longer
 *    lists it: nothing here ever rewrites a stored model;
 *  - only a genuinely unconfigured first run is resolved from the catalog;
 *  - undefined means no model was found and none can be verified, so the caller must not invent
 *    one.
 */
export function resolveChatModel(storedModel: unknown, catalog: ChatCatalog): string | undefined {
  const stored = normalizeChatModel(storedModel)
  if (stored) return stored
  return firstRunChatModel(catalog)
}

/**
 * Where the selected model stands with respect to the CLI that is configured right now:
 *  - `verified`: the CLI listed it;
 *  - `unavailable`: a successful catalog read did not list it;
 *  - `unverified`: the catalog could not be read, so nothing is known either way;
 *  - `none`: nothing is selected and nothing could be resolved.
 */
export type ChatModelStatus = 'verified' | 'unavailable' | 'unverified' | 'none'

/**
 * Which models the chat box offers and which one requests use, decided from stored settings and
 * the live catalog without writing anything. The concepts stay separate on purpose:
 *  - `available`: ids the CLI confirmed it can serve right now (empty when unverified);
 *  - `enabled`: ids the person lets appear in the chat box;
 *  - `selected`: the id a chat turn will send ('' when there is none);
 *  - `selectedStatus`: how well that id is supported by the current CLI.
 * A saved enabled list is the person's choice and is never rewritten; with no saved list every
 * Gemini the CLI reports is enabled; a selection outside the enabled list is kept and shown, so
 * the UI never disagrees with what the CLI is sent.
 */
export function resolveChatModels(input: {
  /** the `agyChatModels` app setting; undefined means the person never touched it */
  savedEnabled: unknown
  /** `providers.agy.model` as stored */
  savedModel?: string | null
  catalog: ChatCatalog
}): {
  models: AgyChatModelInfo[]
  selected: string
  enabled: string[]
  /** ids the current CLI confirmed it can serve; empty when availability is unverified */
  available: string[]
  /** the enabled list came from the live catalog rather than from a saved preference */
  fromCatalog: boolean
  /** a successful catalog read determined availability */
  verified: boolean
  selectedStatus: ChatModelStatus
  /** the CLI could not be reached, so availability is unverified */
  catalogError?: string
} {
  const catalogError =
    typeof input.catalog.error === 'string' && input.catalog.error.trim()
      ? input.catalog.error.trim()
      : undefined
  // A CLI that answered is verified even when it answered with nothing: an empty list is a
  // confirmed "this executable has no models", not an unknown. Only an unreadable catalog leaves
  // availability genuinely unverified.
  const verified = !catalogError
  const available = verified ? dedupeModelIds(input.catalog.models ?? []) : []
  const fromCatalog = input.savedEnabled === undefined && verified
  const enabled =
    input.savedEnabled === undefined
      ? defaultEnabledChatModels(available)
      : sanitizeEnabledChatModels(input.savedEnabled)
  const selected = resolveChatModel(input.savedModel, input.catalog) ?? ''
  // With nothing switched on there is nothing to offer: a verified catalog that had no eligible
  // model is reported as such instead of being padded with a hardcoded seed. Only an unreadable
  // catalog falls back to the seed, and the caller reports it as unverified.
  const list = enabled.length
    ? enabled
    : selected
      ? [selected]
      : verified
        ? []
        : [...AGY_CHAT_DEFAULT_ENABLED]
  const ids = list.includes(selected) ? list : selected ? [selected, ...list] : list
  const selectedStatus: ChatModelStatus = !selected
    ? 'none'
    : verified
      ? available.includes(selected)
        ? 'verified'
        : 'unavailable'
      : 'unverified'
  return {
    models: ids.map((id) => ({
      ...agyChatModelInfo(id),
      enabled: list.includes(id),
      // a model the CLI could not be reached for is never presented as confirmed
      verified: available.includes(id),
    })),
    selected,
    enabled: list,
    available,
    fromCatalog,
    verified,
    selectedStatus,
    ...(catalogError ? { catalogError } : {}),
  }
}

export type AgyQuotaGroup = 'Gemini Models' | 'Claude and GPT models'

export interface AgyChatModelInfo {
  id: string
  label: string
  family: 'gemini' | 'claude' | 'gpt' | 'other'
  /** shared quota pool the model draws from */
  group: AgyQuotaGroup | null
  effort?: 'low' | 'medium' | 'high' | 'xhigh'
  /**
   * Weight class, not Google's naming: `flash` is the light class (Gemini 4 Hydrogen, the retired
   * 3.x Flash), `pro` the heavier Gemini lines (Carbon, Neon, orchestrators, the retired 3.x Pro).
   */
  tier: 'flash' | 'pro' | 'other'
  /**
   * Quota use for the same work, in units of the lightest Gemini at Low effort (= 1). Only the rows
   * that say so in COSTS were measured; see `costMeasured`.
   */
  relativeCost: number
  /** false when `relativeCost` is a conservative estimate that nobody has measured yet */
  costMeasured: boolean
  /** one-line guidance, plain language */
  speed: 'fast' | 'balanced' | 'slow'
  /** set by resolveChatModels only: whether the person has this model switched on */
  enabled?: boolean
  /** set by resolveChatModels only: the current CLI confirmed it can serve this model */
  verified?: boolean
}

/**
 * Quota cost per model id: [pattern, cost, measured].
 *  - the 3.x rows and `claude-sonnet-4-6` are real measurements (see the header) of models the CLI
 *    no longer lists; they stay for an old CLI that still does;
 *  - the Gemini 4 and Claude 5.5 rows are NOT measured. `agy -p /usage` only reports the share of a
 *    window that is left, it lags the call by a minute or more and the person's own use moves it
 *    too, so a single call cannot be attributed (2026-12-10: two hydrogen "OK" calls were
 *    indistinguishable from noise). Until someone measures them these are conservative guesses: the
 *    Hydrogen ladder reuses the measured Flash ladder (low 1, medium 2.2, high 3.4), Carbon reuses
 *    the measured Pro ladder, Neon and the orchestrators are set above Carbon, Claude stays at the
 *    old Claude figure and Opus above it. The UI shows them with a leading "~".
 */
const COSTS: Array<[RegExp, number, boolean]> = [
  [/^gemini-3\.\d-flash-low$/, 1, true],
  [/^gemini-3\.\d-flash-medium$/, 2.2, true],
  [/^gemini-3\.\d-flash-high$/, 3.4, true],
  [/^gemini-3\.\d-pro-low$/, 2.6, true],
  [/^gemini-3\.\d-pro-high$/, 4.7, true],
  [/^gemini-4-hydrogen-low$/, 1, false],
  [/^gemini-4-hydrogen-medium$/, 2.2, false],
  [/^gemini-4-hydrogen-high$/, 3.4, false],
  [/^gemini-4-hydrogen-xhigh$/, 5, false],
  [/^gemini-4-carbon-low$/, 2.6, false],
  [/^gemini-4-carbon-medium$/, 3.6, false],
  [/^gemini-4-carbon-high$/, 4.7, false],
  [/^gemini-4-neon-low$/, 4, false],
  [/^gemini-4-neon-medium$/, 5.5, false],
  [/^gemini-4-neon-high$/, 7, false],
  [/^gemini-4-neon-xhigh$/, 9, false],
  [/^gemini-pro-orchestrator/, 7, false],
  [/^claude-sonnet-4-6$/, 10, true],
  [/^claude-opus-/, 15, false],
  [/^claude-/, 10, false],
  [/^gpt-/, 6, false],
]
/** What an id gets when no row matches. */
const UNKNOWN_COST = 3

const EFFORT_SUFFIX = /-(low|medium|high|xhigh)$/
const EFFORT_LABEL: Record<NonNullable<AgyChatModelInfo['effort']>, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
}

const titleCase = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1)

/**
 * A readable name from the id alone (no catalog lookup, so it works offline): version digits that
 * the id splits with dashes (`5-5`) are joined back (`5.5`), a trailing effort becomes its own word.
 * Distinct ids always get distinct labels: the picker must never show two identical rows.
 */
function labelFromId(id: string, effort: AgyChatModelInfo['effort']): string {
  const base = effort ? id.replace(EFFORT_SUFFIX, '') : id
  const words: string[] = []
  for (const token of base.split('-').filter(Boolean)) {
    const previous = words[words.length - 1]
    if (/^\d+$/.test(token) && previous && /^\d+(\.\d+)*$/.test(previous)) {
      words[words.length - 1] = `${previous}.${token}`
    } else words.push(token)
  }
  const text = words
    .map((word) => (/^\d/.test(word) ? word.toUpperCase() : titleCase(word)))
    .join(' ')
  return effort ? `${text} ${EFFORT_LABEL[effort]}` : text
}

/** What the chat box shows for a model id; unknown ids still get a usable entry. */
export function agyChatModelInfo(id: string): AgyChatModelInfo {
  const lower = id.toLowerCase()
  const family = lower.startsWith('gemini-')
    ? 'gemini'
    : lower.startsWith('claude-')
      ? 'claude'
      : lower.startsWith('gpt-')
        ? 'gpt'
        : 'other'
  const effort = EFFORT_SUFFIX.exec(lower)?.[1] as AgyChatModelInfo['effort']
  const line = parseAgyModelId(id).line
  const tier =
    line === 'hydrogen' || line === 'flash'
      ? 'flash'
      : line === 'carbon' || line === 'neon' || line === 'orchestrator' || line === 'pro'
        ? 'pro'
        : 'other'
  const label =
    family === 'gpt'
      ? labelFromId(id, effort)
          .replace(/^Gpt\b/, 'GPT')
          .replace(/^(GPT Oss)\b/, 'GPT-OSS')
      : family === 'other'
        ? id
        : labelFromId(id, effort)
  const cost = COSTS.find(([pattern]) => pattern.test(lower))
  const relativeCost = cost?.[1] ?? UNKNOWN_COST
  const group: AgyQuotaGroup | null =
    family === 'gemini'
      ? 'Gemini Models'
      : family === 'claude' || family === 'gpt'
        ? 'Claude and GPT models'
        : null
  const speed: AgyChatModelInfo['speed'] =
    effort === 'low' && tier === 'flash'
      ? 'fast'
      : effort === 'high' || effort === 'xhigh' || family === 'claude'
        ? 'slow'
        : 'balanced'
  return {
    id,
    label,
    family,
    group,
    ...(effort ? { effort } : {}),
    tier,
    relativeCost,
    costMeasured: cost?.[2] ?? false,
    speed,
  }
}

/** Keep only well-formed ids, without duplicates; empty or invalid input falls back to the default. */
export function sanitizeEnabledChatModels(value: unknown): string[] {
  const out: string[] = []
  if (Array.isArray(value))
    for (const item of value)
      if (
        typeof item === 'string' &&
        /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(item) &&
        !out.includes(item)
      )
        out.push(item)
  return out.length ? out : [...AGY_CHAT_DEFAULT_ENABLED]
}

/** One reading of the quota, as the chat box shows it. */
export interface AgyChatUsageBucket {
  window: '5h' | 'weekly'
  /** 0..1 left */
  remaining: number
  /** epoch ms the bucket refills */
  resetAt?: number
}

export interface AgyChatUsageState {
  /** quota group -> its buckets; null before the first successful read */
  groups: Array<{ name: string; buckets: AgyChatUsageBucket[] }> | null
  /** epoch ms of the last successful read (0 = never) */
  readAt: number
  /** a read is running right now */
  refreshing: boolean
  /** the last attempt failed (the previous numbers, if any, are still shown) */
  failed: boolean
  /** the CLI is not signed in, so usage (and chat) cannot work until the user logs in */
  needsLogin?: boolean
  /** there is no `agy` on this computer: it has to be installed before anything else */
  cliMissing?: boolean
}

/** The usage buckets that apply to a model (its quota pool), or null when unknown. */
export function usageForModel(
  state: AgyChatUsageState | null | undefined,
  modelId: string,
): AgyChatUsageBucket[] | null {
  const group = agyChatModelInfo(modelId).group
  if (!state?.groups || !group) return null
  return state.groups.find((g) => g.name === group)?.buckets ?? null
}

/** Progress of signing the Antigravity CLI in from the app (see agy-login.ts). */
export type AgyLoginPhase = 'idle' | 'starting' | 'waiting' | 'checking' | 'done' | 'failed'

export interface AgyLoginState {
  phase: AgyLoginPhase
  /** the sign-in page, so the person can open it again */
  url?: string
  error?: 'cli-missing' | 'rejected' | 'timeout' | 'failed'
}

/** Progress of installing the Antigravity CLI from the app (see agy-install.ts). */
export type AgyInstallPhase = 'idle' | 'installing' | 'done' | 'failed'

export interface AgyInstallState {
  phase: AgyInstallPhase
  /** the last lines the installer printed, for the person to read if it fails */
  output?: string
  error?: 'script-failed' | 'not-found-after' | 'timeout' | 'unsupported' | 'busy'
}

export const AGY_CHAT_CHANNELS = {
  state: 'agyChat:state',
  catalog: 'agyChat:catalog',
  select: 'agyChat:select',
  setEnabled: 'agyChat:set-enabled',
  /** broadcast to every window whenever the chat model or the enabled list changes */
  modelChanged: 'agyChat:model-changed',
  usage: 'agyChat:usage',
  refreshUsage: 'agyChat:refresh-usage',
  usageUpdated: 'agyChat:usage-updated',
  activity: 'agyChat:activity',
  loginStart: 'agyChat:login-start',
  loginCode: 'agyChat:login-code',
  loginCancel: 'agyChat:login-cancel',
  loginState: 'agyChat:login-state',
  installStart: 'agyChat:install-start',
  installState: 'agyChat:install-state',
} as const

export interface AgyChatState {
  /** models the user lets appear in the chat box, with metadata */
  models: AgyChatModelInfo[]
  /** the model chat requests use now; '' when there is nothing usable */
  selected: string
  /** whether Antigravity is the active chat provider */
  active: boolean
  /** ids the installed CLI confirmed it can serve (empty when the catalog could not be read) */
  available: string[]
  /** how well the selected model is supported by the CLI configured now */
  selectedStatus: ChatModelStatus
  /** set when `agy models` could not be read, so the list is unverified */
  catalogError?: string
}

export interface AgyChatCatalog {
  /** every model `agy models` reports (empty when the CLI is unavailable) */
  all: AgyChatModelInfo[]
  enabled: string[]
  error?: string
}

/** What a renderer can call; implemented by the shared preload helper. */
export interface AgyChatApi {
  getAgyChatState(): Promise<AgyChatState>
  getAgyChatCatalog(): Promise<AgyChatCatalog>
  /**
   * Choose a chat model. `activateProvider` makes Antigravity the active provider in the same
   * atomic write, so a provider switch can never be half-applied.
   */
  selectAgyChatModel(id: string, activateProvider?: boolean): Promise<boolean>
  setAgyChatEnabledModels(ids: string[]): Promise<string[] | null>
  /** every window hears this after a model selection or an enabled-list change */
  onAgyChatModelChanged(handler: () => void): () => void
  getAgyChatUsage(): Promise<AgyChatUsageState>
  refreshAgyChatUsage(): Promise<AgyChatUsageState>
  onAgyChatUsage(handler: (state: AgyChatUsageState) => void): () => void
  /** live steps of a chat turn (thinking, tool use, writing) for the thinking strip */
  onAgyChatActivity(handler: (activity: AgyActivity) => void): () => void
  /** open the Google sign-in page; resolves once the CLI is waiting for the code */
  startAgyLogin(): Promise<AgyLoginState>
  /** the code the sign-in page shows */
  submitAgyLoginCode(code: string): Promise<boolean>
  cancelAgyLogin(): Promise<void>
  onAgyLogin(handler: (state: AgyLoginState) => void): () => void
  /** download and run Google's own installer for the Antigravity CLI (once the person agreed) */
  startAgyInstall(): Promise<AgyInstallState>
  onAgyInstall(handler: (state: AgyInstallState) => void): () => void
}
