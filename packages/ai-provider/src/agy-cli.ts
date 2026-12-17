import { diagHook, observeChild } from './diag-hook'
import { spawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  access,
  chmod,
  constants as fsConstants,
  mkdtemp,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import type { AgentImage, AgentMessage, AgentToolCall, AgentToolDef } from '@genoffice/agent-core'
import type { StreamCallbacks } from './protocols/shared'
import type { AiChatResponse, AiProviderConfig, AiTokenUsage, CodexModelCatalog } from './types'
import { AiTimeoutError } from './watchdog'
import { publishAgyActivity, type AgyActivity } from './agy-activity'
import {
  AgyError,
  agyErrorKindOf,
  agyTruncatedError,
  classifyAgyFailure,
  hasAgyPrintTimeoutWarning,
} from './agy-errors'
import { resolveAgyEffort, type AgyEffort, type AgyTask } from './agy-effort'
import { readAgyCapabilities, type AgyCapabilities } from './agy-capabilities'
import { agyMachineSemaphore, type AgyMachineSemaphore } from './agy-lock'

/**
 * "Antigravity CLI" provider (`agy`). Unlike the HTTP providers this drives the
 * user's local Antigravity agent in non-interactive print mode, one process per
 * request, so the account, quota and model access are the user's own.
 *
 * Limits (by design, not bugs):
 *  - text + image only: GenOffice's function-calling tools cannot be mapped onto
 *    agy's internal tools, so they go through a text protocol instead: the tools are
 *    described in the prompt, agy answers with <tool_call> blocks and the host runs
 *    them (see agy-tools.ts);
 *  - fresh calls flatten history; verified append-only turns can resume by conversation id;
 *  - slower than an API call: each request starts the agent (several seconds)
 *    and carries ~15-30k tokens of agent overhead on the account's quota.
 */

import { AGY_DEFAULT_MODEL } from './agy-meta'
import { AGY_CHAT_DEFAULT_MODEL, firstRunChatModel, normalizeChatModel } from './agy-chat'
import { agyChatDefaultRecord, recordAgyChatDefault } from './agy-default'
import { agyPreferredModel, migrateAgyModelId, pickAgyModel } from './agy-models'
import {
  AGY_SCHEMA_NATIVE_RETRY_NOTE,
  AGY_SCHEMA_TURN_NOTE,
  AGY_STRUCTURED_RETRY_NOTE,
  AGY_TEXT_RETRY_NOTE,
  agyToolTurnSchema,
  hasAgyToolEnvelopeInText,
  readAgyTurnFromText,
  readStructuredToolTurn,
  renderAgyStructuredTurn,
  resolveAgyToolProtocol,
  type AgyToolProtocol,
  type StructuredToolTurn,
} from './agy-structured-turn'
import {
  agyCallId,
  agyToolList,
  agyToolNote,
  renderAgyToolCalls,
  renderAgyToolResult,
} from './agy-tools'
import { createAgyLimiter, Limiter } from './agy-limiter'
export { createAgyLimiter, Limiter }
import { agyResidentManager, isResidentEligible, renderCausalMessages } from './agy-resident'
import {
  agyAppendOnly,
  agyConversationError,
  agyConversationStore,
  agyHash,
  agyMessageHash,
  agyResumeEnabled,
  type AgyConversationTurn,
} from './agy-conversation'

export { AGY_CHAT_DEFAULT_MODEL } from './agy-chat'
export {
  AGY_CAPABILITIES,
  AGY_DEFAULT_MODEL,
  AGY_PROVIDER_ID,
  AGY_PROVIDER_META,
  isCliProvider,
} from './agy-meta'

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

export const AGY_MAX_CONCURRENCY = 2
export const AGY_REQUEST_TIMEOUT_MS = 480_000
export const AGY_MODELS_TIMEOUT_MS = 30_000
export const AGY_MODELS_CACHE_MS = 3 * 60_000
/** one staged file */
export const AGY_MAX_FILE_BYTES = 20 * 1024 * 1024
/** all files of one request */
export const AGY_MAX_TOTAL_BYTES = 40 * 1024 * 1024
export const AGY_MAX_FILES = 12
/** flattened prompt cap; the oldest turns are dropped first */
export const AGY_MAX_PROMPT_CHARS = 400_000
const MAX_STDERR_CHARS = 8_000
const MAX_LINE_CHARS = 8 * 1024 * 1024
const PING_INTERVAL_MS = 5_000

// ---------------------------------------------------------------------------
// Path + argument validation (nothing user-controlled ever reaches a shell)
// ---------------------------------------------------------------------------

const SHELL_META = /[\0\r\n&|<>^%"'`;$(){}*?!]/
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/

export function isSafeAgyModelId(model: string): boolean {
  return MODEL_ID.test(model)
}

export interface AgyFsDeps {
  isFile(path: string): Promise<boolean>
  /** POSIX execute bit (never consulted on win32) */
  isExecutable(path: string): Promise<boolean>
  /**
   * `$SHELL -lc 'command -v agy'` with a short timeout (macOS GUI apps do not
   * inherit the shell PATH). Resolves with the printed path, or undefined.
   */
  loginShellLookup(shell: string): Promise<string | undefined>
  /**
   * Windows: the PATH as the registry holds it (the person's, then the machine's), which can be
   * newer than the one this app was started with: a program installed after the app was opened is
   * on the registry PATH but not on the app's. Undefined elsewhere or when it could not be read.
   */
  registryPath?(): Promise<string | undefined>
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  home: string
}

/** The one fixed command line of the login-shell lookup; no user text is ever interpolated. */
export const AGY_LOGIN_SHELL_COMMAND = 'command -v agy'

/** The value of `Path` in the output of `reg query <key> /v Path`, still with its %VARIABLES%. */
export function parseRegistryPathOutput(stdout: string): string | undefined {
  const match = /^\s*Path\s+REG_(?:EXPAND_)?SZ\s+(.*)$/im.exec(stdout)
  const value = match?.[1]?.trim()
  return value || undefined
}

/** `%LOCALAPPDATA%\x` with the variables replaced from `env` (a variable that is not set stays as written). */
export function expandWindowsVariables(value: string, env: NodeJS.ProcessEnv): string {
  const lookup = new Map(Object.entries(env).map(([key, text]) => [key.toLowerCase(), text ?? '']))
  return value.replace(
    /%([^%]+)%/g,
    (whole, name: string) => lookup.get(name.toLowerCase()) ?? whole,
  )
}

const REGISTRY_PATH_KEYS = [
  'HKCU\\Environment',
  'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment',
]

function readRegistryPath(): Promise<string | undefined> {
  if (process.platform !== 'win32') return Promise.resolve(undefined)
  const query = (key: string): Promise<string | undefined> =>
    new Promise((resolve) => {
      try {
        const child = spawn('reg.exe', ['query', key, '/v', 'Path'], {
          shell: false,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 3000,
        })
        let out = ''
        child.stdout.on('data', (chunk: Buffer) => {
          if (out.length < 65_536) out += chunk.toString('utf8')
        })
        child.on('error', () => resolve(undefined))
        child.on('close', () => resolve(parseRegistryPathOutput(out)))
      } catch {
        resolve(undefined)
      }
    })
  return Promise.all(REGISTRY_PATH_KEYS.map(query)).then((values) => {
    const found = values.filter((value): value is string => !!value)
    return found.length ? found.join(';') : undefined
  })
}

const realFsDeps: AgyFsDeps = {
  isFile: async (path) => {
    try {
      return (await stat(path)).isFile()
    } catch {
      return false
    }
  },
  isExecutable: async (path) => {
    try {
      await access(path, fsConstants.X_OK)
      return true
    } catch {
      return false
    }
  },
  loginShellLookup: (shell) =>
    new Promise<string | undefined>((resolve) => {
      try {
        const child = spawn(shell, ['-lc', AGY_LOGIN_SHELL_COMMAND], {
          shell: false,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 3000,
        })
        let out = ''
        child.stdout.on('data', (c: Buffer) => {
          if (out.length < 4096) out += c.toString('utf8')
        })
        child.on('error', () => resolve(undefined))
        child.on('close', () => resolve(out.trim().split(/\r?\n/).pop() || undefined))
      } catch {
        resolve(undefined)
      }
    }),
  registryPath: readRegistryPath,
  platform: process.platform,
  env: process.env,
  home: homedir(),
}

/** Throws a user-readable error unless `path` is an absolute, metacharacter-free path of an existing executable file. */
export async function validateAgyCliPath(
  path: string,
  deps: AgyFsDeps = realFsDeps,
): Promise<void> {
  const win = deps.platform === 'win32'
  const absolute = win ? win32.isAbsolute(path) : posix.isAbsolute(path)
  if (!path || SHELL_META.test(path) || !absolute) {
    throw new Error('The Antigravity CLI path must be an absolute path to the agy executable')
  }
  // shell:false cannot run .cmd/.bat (and must not), so Windows needs the real .exe
  if (win && !/\.exe$/i.test(path)) {
    throw new Error('The Antigravity CLI path must point to agy.exe')
  }
  if (!(await deps.isFile(path))) throw new Error(`Antigravity CLI not found at ${path}`)
  if (!win && !(await deps.isExecutable(path))) {
    throw new Error(`Antigravity CLI at ${path} is not executable (chmod +x)`)
  }
}

/** Platform-appropriate default install locations, in lookup order (after PATH). */
export function agyDefaultLocations(deps: Pick<AgyFsDeps, 'platform' | 'env' | 'home'>): string[] {
  if (deps.platform === 'win32') {
    const base = deps.env.LOCALAPPDATA
    const list: string[] = []
    if (base) {
      list.push(
        win32.join(base, 'agy', 'bin', 'agy.exe'),
        win32.join(base, 'Programs', 'agy', 'bin', 'agy.exe'),
        win32.join(base, 'Programs', 'Antigravity', 'bin', 'agy.exe'),
        win32.join(base, 'Programs', 'Antigravity IDE', 'bin', 'agy.exe'),
      )
    }
    const home = deps.env.USERPROFILE || deps.home
    if (home) list.push(win32.join(home, '.agy', 'bin', 'agy.exe'))
    return list
  }
  const list = ['/usr/local/bin/agy', '/opt/homebrew/bin/agy']
  if (deps.home) {
    list.unshift(
      posix.join(deps.home, '.local', 'bin', 'agy'),
      posix.join(deps.home, '.agy', 'bin', 'agy'),
    )
  }
  return list
}

/** Short, OS-appropriate description of where auto-detection looks (for the settings hint). */
export function agyAutoDetectHint(platform: NodeJS.Platform): string {
  return platform === 'win32'
    ? 'PATH (including one set after GenOffice was opened), then %LOCALAPPDATA%\\agy\\bin\\agy.exe'
    : 'PATH, ~/.local/bin, ~/.agy/bin, /usr/local/bin, /opt/homebrew/bin, then your login shell'
}

/**
 * The configured path, else `agy` on PATH, else the per-user install location,
 * else (POSIX) the user's login shell. The result is always validated; failure
 * explains how to fix it.
 */
export async function resolveAgyCliPath(
  configured: string | undefined,
  deps: AgyFsDeps = realFsDeps,
): Promise<string> {
  const explicit = configured?.trim()
  if (explicit) {
    await validateAgyCliPath(explicit, deps)
    return explicit
  }
  const win = deps.platform === 'win32'
  const pathJoin = win ? win32.join : posix.join
  const candidates: string[] = []
  const pathVar = deps.env.PATH ?? deps.env.Path ?? ''
  for (const dir of pathVar.split(win ? ';' : ':')) {
    const trimmed = dir.trim().replace(/^"|"$/g, '')
    if (trimmed) candidates.push(pathJoin(trimmed, win ? 'agy.exe' : 'agy'))
  }
  // The PATH the registry holds now: a person who installed agy after opening GenOffice has it
  // there, though this process still has the old one.
  if (win && deps.registryPath) {
    const registry = await deps.registryPath().catch(() => undefined)
    for (const dir of (registry ? expandWindowsVariables(registry, deps.env) : '').split(';')) {
      const trimmed = dir.trim().replace(/^"|"$/g, '')
      if (trimmed && !trimmed.includes('%')) candidates.push(pathJoin(trimmed, 'agy.exe'))
    }
  }
  candidates.push(...agyDefaultLocations(deps))
  const tryCandidate = async (candidate: string): Promise<boolean> => {
    try {
      await validateAgyCliPath(candidate, deps)
      return true
    } catch {
      return false
    }
  }
  for (const candidate of candidates) if (await tryCandidate(candidate)) return candidate
  // Finder-launched Electron has a minimal PATH: ask the user's login shell, once, with a fixed command.
  const shell = deps.env.SHELL?.trim()
  if (!win && shell && posix.isAbsolute(shell) && !SHELL_META.test(shell)) {
    const found = (await deps.loginShellLookup(shell))?.trim()
    if (found && (await tryCandidate(found))) return found
  }
  throw new Error(
    'Antigravity CLI (agy) was not found. Install it, or set its full path in Settings → AI Model.',
  )
}

export interface AgyArgsInput {
  model: string
  stagingDir: string
  timeoutMs: number
  /** `--effort`: only ever set after the installed agy was found to support it */
  effort?: AgyEffort | undefined
  /** `--json-schema <file>`: absolute path of a schema file whose root is an object */
  jsonSchemaPath?: string | undefined
  conversationId?: string | undefined
}

/**
 * Argument vector for one print-mode turn. The prompt travels on stdin as one
 * stream-json message (`-p ""` selects print mode), so neither the Windows
 * command-line limit nor shell quoting applies. `--sandbox` keeps the agent's
 * terminal restricted; permissions are never auto-approved.
 */
export function buildAgyArgs(input: AgyArgsInput): string[] {
  if (!isSafeAgyModelId(input.model)) throw new Error('Invalid Antigravity model id')
  if (
    input.conversationId !== undefined &&
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(input.conversationId)
  )
    throw new Error('Invalid Antigravity conversation id')
  const printTimeoutS = Math.max(10, Math.floor(input.timeoutMs / 1000) - 5)
  return [
    '-p',
    '',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--model',
    input.model,
    '--sandbox',
    '--disable-slash-commands',
    '--print-timeout',
    `${printTimeoutS}s`,
    ...(input.effort ? ['--effort', input.effort] : []),
    ...(input.jsonSchemaPath ? ['--json-schema', input.jsonSchemaPath] : []),
    ...(input.conversationId ? ['--conversation', input.conversationId] : []),
    '--add-dir',
    input.stagingDir,
  ]
}

/** The single stdin line that starts a turn. */
export function buildAgyStdin(prompt: string): string {
  return `${JSON.stringify({ event: 'user', message: { content: prompt } })}\n`
}

// ---------------------------------------------------------------------------
// Output parsing
// ---------------------------------------------------------------------------

/** `agy models` prints tab-separated `id<TAB>Display Name`; progress noise may share the stream. */
export function parseAgyModels(output: string): string[] {
  const ids: string[] = []
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const id = line.split('\t')[0]!.trim()
    // noise such as "Fetching available models..." has spaces and no tab
    if (!line.includes('\t') || !isSafeAgyModelId(id)) continue
    if (!ids.includes(id)) ids.push(id)
  }
  return ids
}

export interface AgyUsage {
  input_tokens?: number
  output_tokens?: number
  thinking_tokens?: number
  cache_read_tokens?: number
  total_tokens?: number
}

/** an action the sandboxed headless agent was not allowed to take (`result.denied_actions`) */
export interface AgyDeniedAction {
  action: string
  displayName: string
}

export type AgyEvent =
  | { kind: 'init'; model?: string; conversationId?: string }
  | { kind: 'text'; text: string; stepIndex: number; done: boolean }
  | {
      kind: 'step'
      stepType: string
      state?: string
      toolName?: string
      /** the main argument of a tool call (file, command, query), as agy reports it */
      toolTarget?: string
      /** `path` when the target came from a file/URI parameter (shown by base name only) */
      toolTargetKind?: 'path' | 'text'
      durationSeconds?: number
      thinkingTokens?: number
    }
  | {
      kind: 'result'
      ok: boolean
      response: string
      error?: string
      usage?: AgyUsage
      conversationId?: string
      deniedActions?: AgyDeniedAction[]
      /** `result.structured_output`: the validated object when `--json-schema` was given */
      structured?: unknown
    }

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function parseDeniedActions(value: unknown): AgyDeniedAction[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined
  return value.flatMap((item) => {
    const entry = record(item)
    if (!entry) return []
    return [
      {
        action: typeof entry.action === 'string' ? entry.action : '',
        displayName: typeof entry.display_name === 'string' ? entry.display_name : '',
      },
    ]
  })
}

const TARGET_KEY_ORDER = [
  'commandline',
  'command',
  'absolutepath',
  'targetfile',
  'filepath',
  'path',
  'file',
  'uri',
  'url',
  'query',
  'pattern',
  'searchterm',
  'searchpath',
]

const PATH_KEYS = new Set(['absolutepath', 'targetfile', 'filepath', 'path', 'file', 'uri', 'url'])

/** The main argument of a tool call: file, command or query first, any other string as a fallback. */
export function pickAgyToolTarget(
  parameters: Record<string, unknown> | undefined,
): { value: string; kind: 'path' | 'text' } | undefined {
  if (!parameters) return undefined
  const entries = Object.entries(parameters).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== '',
  )
  for (const wanted of TARGET_KEY_ORDER) {
    const hit = entries.find(([key]) => key.toLowerCase() === wanted)
    if (hit) return { value: hit[1], kind: PATH_KEYS.has(wanted) ? 'path' : 'text' }
  }
  return entries[0] ? { value: entries[0][1], kind: 'text' } : undefined
}

/** One NDJSON line of `--output-format stream-json`; unknown or malformed lines yield null. */
export function parseAgyStreamLine(line: string): AgyEvent | null {
  const trimmed = line.trim()
  if (!trimmed.startsWith('{')) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return null
  }
  const obj = record(parsed)
  if (!obj) return null
  if (obj.event === 'init') {
    const init = record(obj.init)
    return {
      kind: 'init',
      ...(typeof init?.model === 'string' ? { model: init.model } : {}),
      ...(typeof obj.conversation_id === 'string' ? { conversationId: obj.conversation_id } : {}),
    }
  }
  if (obj.event === 'step_update') {
    const step = record(obj.step_update)
    if (!step) return null
    const stepType = typeof step.step_type === 'string' ? step.step_type : ''
    if (stepType === 'agent_response' && typeof step.text_delta === 'string') {
      return {
        kind: 'text',
        text: step.text_delta,
        stepIndex: typeof step.step_index === 'number' ? step.step_index : 0,
        done: step.state === 'DONE',
      }
    }
    const info = record(step.tool_info)
    const parameters = record(info?.parameters)
    const target = pickAgyToolTarget(parameters)
    const usage = record(step.usage)
    return {
      kind: 'step',
      stepType,
      ...(typeof step.state === 'string' ? { state: step.state } : {}),
      ...(typeof step.tool_name === 'string' ? { toolName: step.tool_name } : {}),
      ...(target ? { toolTarget: target.value, toolTargetKind: target.kind } : {}),
      ...(typeof step.duration_seconds === 'number'
        ? { durationSeconds: step.duration_seconds }
        : {}),
      ...(typeof usage?.thinking_tokens === 'number'
        ? { thinkingTokens: usage.thinking_tokens }
        : {}),
    }
  }
  if (obj.event === 'result') {
    const result = record(obj.result)
    if (!result) return null
    const ok = result.status === 'SUCCESS'
    return {
      kind: 'result',
      ok,
      response: typeof result.response === 'string' ? result.response : '',
      ...(typeof result.error === 'string' ? { error: result.error } : {}),
      ...(record(result.usage) ? { usage: result.usage as AgyUsage } : {}),
      ...(typeof result.conversation_id === 'string'
        ? { conversationId: result.conversation_id }
        : {}),
      ...(parseDeniedActions(result.denied_actions)
        ? { deniedActions: parseDeniedActions(result.denied_actions)! }
        : {}),
      ...(result.structured_output !== undefined && result.structured_output !== null
        ? { structured: result.structured_output }
        : {}),
    }
  }
  return null
}

export function agyUsageToTokenUsage(usage: AgyUsage): AiTokenUsage {
  const out: AiTokenUsage = {}
  if (typeof usage.input_tokens === 'number') out.promptTokenCount = usage.input_tokens
  if (typeof usage.output_tokens === 'number') out.candidatesTokenCount = usage.output_tokens
  if (typeof usage.thinking_tokens === 'number') out.thoughtsTokenCount = usage.thinking_tokens
  if (typeof usage.cache_read_tokens === 'number') {
    out.cachedContentTokenCount = usage.cache_read_tokens
  }
  if (typeof usage.total_tokens === 'number') out.totalTokenCount = usage.total_tokens
  return out
}

/** First useful lines of an agy error, without the trailing model list it echoes. */
export function cleanAgyError(message: string): string {
  const head = message.split(/\r?\n(?:Available models:|Usage of )/)[0] ?? message
  const text = head.replace(/\s+/g, ' ').trim()
  return text.length > 400 ? `${text.slice(0, 400)}…` : text
}

// ---------------------------------------------------------------------------
// Prompt flattening + staging
// ---------------------------------------------------------------------------

export const AGY_SYSTEM_NOTE =
  'You are answering inside a desktop office suite through a plain text channel. ' +
  "The host application's document-editing tools are NOT available in this session: " +
  'you cannot open, edit, create or save the user’s documents, and you must not try. ' +
  'Reply with text only. Do not run shell commands, browse the web or modify any file. ' +
  'The only files you may read are the attachments listed below, which sit in the current directory. ' +
  'If the user asks for an edit you cannot perform, say so briefly and provide the revised text they can paste.'

/** Same text channel, but the host runs the document tools that agy requests in <tool_call> blocks. */
export const AGY_TOOLS_SYSTEM_NOTE =
  'You are answering inside a desktop office suite through a plain text channel. ' +
  'You cannot open, edit or save documents yourself, and you must not run shell commands, browse the web or modify any file. ' +
  'The only files you may read are the attachments listed below, which sit in the current directory. ' +
  'Everything you can do to the user’s documents goes through the host tools described below.'

const AGY_TOOLS_RETRY_NOTE =
  'The previous attempt did not follow the host tool protocol. This is a plain-text-only turn: do not make native function/API calls or emit function-call JSON. For a document action, return only a valid GenOffice <tool_call>{"name":"tool_name","arguments":{...}}</tool_call> block using one of the listed host tools, then stop. Do not claim completion unless a Tool result confirms it.'

const MALFORMED_NATIVE_FUNCTION_CALL =
  /your previous response contained an improperly formatted function call/i

function isMalformedNativeFunctionCall(value: unknown): boolean {
  const message = value instanceof Error ? value.message : typeof value === 'string' ? value : ''
  return MALFORMED_NATIVE_FUNCTION_CALL.test(message)
}

function reportAgyDiagnostic(
  cb: StreamCallbacks,
  record: {
    provider: 'agy'
    status: 'retry' | 'success' | 'failure'
    reason: 'malformed_native_call' | 'malformed_host_tool_call' | 'cli_result'
    attempts: number
    toolCallCount?: number
  },
): void {
  try {
    cb.onDiagnostic?.(record)
  } catch {
    // Optional diagnostics must never interrupt a document action.
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function imageExtension(image: AgentImage): string {
  const subtype = image.mime.split('/')[1]?.toLowerCase() ?? ''
  if (subtype === 'jpeg' || subtype === 'jpg') return '.jpg'
  if (subtype === 'png') return '.png'
  if (subtype === 'webp') return '.webp'
  if (subtype === 'gif') return '.gif'
  return '.png'
}

export interface AgyStagedFile {
  /** file name inside the staging directory (no separators) */
  name: string
  bytes: Uint8Array
}

export interface AgyPromptPlan {
  prompt: string
  files: AgyStagedFile[]
}

/** base64 payload size without decoding it */
function base64Bytes(base64: string): number {
  const clean = base64.length
  const pad = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  return Math.floor((clean * 3) / 4) - pad
}

/**
 * Flatten system prompt + chat history into one prompt and collect the image
 * attachments to stage. Oldest turns are dropped to respect AGY_MAX_PROMPT_CHARS;
 * only the newest AGY_MAX_FILES images within the size caps are staged (an image
 * that cannot be staged is mentioned in the prompt so the model does not guess).
 */
export function buildAgyPrompt(
  system: string,
  messages: AgentMessage[],
  tools: AgentToolDef[] = [],
  protocol: AgyToolProtocol = 'text',
): AgyPromptPlan {
  const structured = protocol === 'schema' && tools.length > 0
  // newest-first image budget
  const staged = new Map<AgentImage, string>()
  const skipped = new Set<AgentImage>()
  let total = 0
  let count = 0
  const allImages: AgentImage[] = []
  for (const m of messages) if (m.role === 'user') allImages.push(...(m.images ?? []))
  for (const image of [...allImages].reverse()) {
    const size = base64Bytes(image.base64)
    if (count >= AGY_MAX_FILES || size > AGY_MAX_FILE_BYTES || total + size > AGY_MAX_TOTAL_BYTES) {
      skipped.add(image)
      continue
    }
    total += size
    count++
    staged.set(image, '')
  }
  // names in chronological order
  const files: AgyStagedFile[] = []
  let n = 0
  for (const image of allImages) {
    if (!staged.has(image)) continue
    n++
    const name = `image-${n}${imageExtension(image)}`
    staged.set(image, name)
    files.push({ name, bytes: Buffer.from(image.base64, 'base64') })
  }

  const turns: string[] = []
  for (const m of messages) {
    if (m.role === 'user') {
      const refs = (m.images ?? []).map((image) =>
        staged.has(image)
          ? `[attached image: ${staged.get(image)}]`
          : '[an attached image was too large or too many images; it is not available]',
      )
      turns.push(`User: ${[m.text, ...refs].filter(Boolean).join('\n')}`)
    } else if (m.role === 'assistant') {
      if (structured && m.toolCalls?.length) {
        turns.push(`Assistant: ${renderAgyStructuredTurn(m.text, m.toolCalls)}`)
        continue
      }
      const calls = m.toolCalls?.length ? renderAgyToolCalls(m.toolCalls) : ''
      const said = [m.text.trim(), calls].filter(Boolean).join('\n')
      if (said) turns.push(`Assistant: ${said}`)
    } else {
      for (const r of m.results) {
        if (tools.length) {
          turns.push(renderAgyToolResult(r))
          continue
        }
        const out = r.output.length > 2000 ? `${r.output.slice(0, 2000)}…` : r.output
        turns.push(`Tool result (${r.name}): ${out}`)
      }
    }
  }
  const header =
    `${tools.length ? AGY_TOOLS_SYSTEM_NOTE : AGY_SYSTEM_NOTE}\n\n` +
    (system.trim() ? `Instructions from the application:\n${system.trim()}\n\n` : '') +
    (tools.length
      ? `${structured ? `${AGY_SCHEMA_TURN_NOTE}\n\nGenOffice tools:\n${agyToolList(tools)}` : agyToolNote(tools)}\n\n`
      : '') +
    (files.length
      ? `Attachments in the current directory: ${files.map((f) => f.name).join(', ')}\n\n`
      : '')
  const footer =
    '\n\nWrite the Assistant’s next reply to the last User message.' +
    (tools.length
      ? structured
        ? ' Reply through the response schema only ("text" and "tool_calls"); never invoke native Antigravity tools or request their approval.'
        : ' For document actions, output GenOffice <tool_call> blocks only; never invoke native Antigravity tools or request their approval.'
      : '')
  const budget = AGY_MAX_PROMPT_CHARS - header.length - footer.length
  // keep the newest turns that fit; the last turn is always kept (truncated if huge)
  const kept: string[] = []
  let used = 0
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]!
    if (used + turn.length > budget) {
      if (kept.length === 0) kept.unshift(turn.slice(turn.length - Math.max(0, budget)))
      break
    }
    kept.unshift(turn)
    used += turn.length + 2
  }
  const dropped = turns.length - kept.length
  const body =
    (dropped > 0 ? `(${dropped} earlier message(s) omitted for length)\n\n` : '') +
    `Conversation:\n${kept.join('\n\n')}`
  return { prompt: `${header}${body}${footer}`, files }
}

// ---------------------------------------------------------------------------
// Process runner
// ---------------------------------------------------------------------------

export interface AgyRunDeps extends AgyFsDeps {
  spawn(
    command: string,
    args: string[],
    options: { cwd: string; env: NodeJS.ProcessEnv },
  ): ChildProcessWithoutNullStreams
  killTree(child: ChildProcessWithoutNullStreams): void
  makeStagingDir(): Promise<string>
  removeDir(dir: string): Promise<void>
  writeFile(path: string, bytes: Uint8Array): Promise<void>
  /**
   * Machine-wide concurrency cap shared with every other GenOffice process (see agy-lock.ts).
   * Absent in tests, which then run without it.
   */
  machineSemaphore?: AgyMachineSemaphore
  /** Optional flags of the installed agy (`agy --help`, read once). Absent: none are assumed. */
  capabilities?(cliPath: string): Promise<AgyCapabilities>
  /** Optional sink for one-line lifecycle diagnostics (resident worker retire). Defaults to console.info. */
  log?(line: string): void
}

/** SIGKILL escalation delay after the polite SIGTERM on POSIX */
export const AGY_KILL_GRACE_MS = 2000

/**
 * Kill the child and everything it started. Windows: `taskkill /T /F`. POSIX:
 * the child leads its own process group (spawned detached), so signal the group
 * with SIGTERM and escalate to SIGKILL after a grace period.
 */
export function killProcessTree(
  child: Pick<ChildProcessWithoutNullStreams, 'pid' | 'kill'>,
  platform: NodeJS.Platform = process.platform,
  signalGroup: (pid: number, signal: NodeJS.Signals) => void = (pid, signal) =>
    process.kill(pid, signal),
  runTaskkill: (pid: number) => void = (pid) => {
    const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
      shell: false,
    })
    killer.on('error', () => child.kill())
    killer.unref()
  },
): void {
  const pid = child.pid
  if (pid === undefined) return
  if (platform === 'win32') {
    try {
      runTaskkill(pid)
    } catch {
      child.kill()
    }
    return
  }
  const send = (signal: NodeJS.Signals) => {
    try {
      signalGroup(-pid, signal)
    } catch {
      try {
        child.kill(signal)
      } catch {
        /* already gone */
      }
    }
  }
  send('SIGTERM')
  setTimeout(() => send('SIGKILL'), AGY_KILL_GRACE_MS).unref()
}

export const realRunDeps: AgyRunDeps = {
  ...realFsDeps,
  spawn: (command, args, options) =>
    spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    }),
  killTree: killProcessTree,
  makeStagingDir: async () => {
    const dir = await mkdtemp(join(tmpdir(), 'genoffice-agy-'))
    if (process.platform !== 'win32') await chmod(dir, 0o700)
    return dir
  },
  removeDir: (dir) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  writeFile: (path, bytes) => writeFile(path, bytes),
  machineSemaphore: agyMachineSemaphore,
  capabilities: (cliPath) => readAgyCapabilities(cliPath),
}

function abortError(): Error {
  const error = new Error('Request aborted')
  error.name = 'AbortError'
  return error
}

const requestLimiter = createAgyLimiter(AGY_MAX_CONCURRENCY)

export interface AgyRunOptions {
  /** ties the lines of this run in the diagnostic log to the request that started it */
  reqId?: string | undefined
  cliPath?: string | undefined
  model: string
  conversationId?: string | undefined
  prompt: string
  files?: AgyStagedFile[]
  signal?: AbortSignal | undefined
  timeoutMs?: number
  /** streamed assistant text */
  onText?: (text: string) => void
  onUsage?: (usage: AiTokenUsage) => void
  /** fires on every stdout chunk and on a 5 s heartbeat while the process lives */
  onActivity?: () => void
  /** every non-text step the agent reports (thinking finished, tool started/finished) */
  onStep?: (step: Extract<AgyEvent, { kind: 'step' }>) => void
  /** the first piece of answer text arrived */
  onFirstText?: () => void
  limiter?: Limiter
  /** what the run is for: picks the default `--effort` (see agy-effort.ts) */
  task?: AgyTask | undefined
  /** explicit `--effort` for this run; ignored for models that carry their effort in the id */
  effort?: AgyEffort | undefined
  /**
   * JSON schema (root must be `type: "object"`) the final answer has to satisfy. Passed as
   * `--json-schema` when the installed agy supports it; the validated object comes back as
   * `structured`. Without support the schema is dropped and `text` carries the model's own JSON.
   */
  jsonSchema?: Record<string, unknown> | undefined
  /**
   * `--print-timeout` expiry makes agy return what it has and exit 0. That is a failure by
   * default (a cut-off answer is never presented as complete); set this to receive the partial
   * text with `truncated: true` instead.
   */
  allowPartial?: boolean | undefined
}

export interface AgyRunResult {
  text: string
  usage?: AiTokenUsage
  /** agy's own conversation id (names its `brain/<id>` working folder) */
  conversationId?: string
  /** sandbox refusals reported with the result, if any */
  deniedActions?: AgyDeniedAction[]
  /** `result.structured_output` when a schema was enforced */
  structured?: unknown
  /** only with `allowPartial`: the run hit its time limit and `text` is incomplete */
  truncated?: boolean
}

/** Largest schema passed to `--json-schema`; a schema is a few lines, never a document. */
const MAX_SCHEMA_CHARS = 32_000

function schemaText(schema: Record<string, unknown>): string {
  if (schema.type !== 'object') throw new Error('The JSON schema root must be "type": "object"')
  const text = JSON.stringify(schema)
  if (text.length > MAX_SCHEMA_CHARS) throw new Error('The JSON schema is too large')
  return text
}

/**
 * Run one print-mode turn. Resolves with the full text; rejects with an
 * AbortError on cancel, AiTimeoutError on timeout, or a plain Error carrying
 * agy's own message. Stderr is progress noise and is only consulted when the
 * process fails without a JSON result. Prompts and file contents are never logged.
 */
export async function runAgy(
  options: AgyRunOptions,
  deps: AgyRunDeps = realRunDeps,
): Promise<AgyRunResult> {
  const timeoutMs = options.timeoutMs ?? AGY_REQUEST_TIMEOUT_MS
  const files = options.files ?? []
  if (files.length > AGY_MAX_FILES) throw new Error('Too many attachments for Antigravity')
  let totalBytes = 0
  for (const file of files) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(file.name)) throw new Error('Invalid file name')
    if (file.bytes.byteLength > AGY_MAX_FILE_BYTES) throw new Error('Attachment is too large')
    totalBytes += file.bytes.byteLength
  }
  if (totalBytes > AGY_MAX_TOTAL_BYTES) throw new Error('Attachments are too large')
  const schema = options.jsonSchema ? schemaText(options.jsonSchema) : undefined
  const cliPath = await resolveAgyCliPath(options.cliPath, deps)
  // background features (OCR, media, search) keep whatever id the settings stored; one that the CLI
  // retired is sent as its current equivalent instead of failing with an unknown-model error
  const model = remapRetiredAgyModel(options.model, options.cliPath, { defaults: true })
  const limiter = options.limiter ?? requestLimiter
  const release = await limiter.acquire(options.signal)
  let releaseMachine: (() => Promise<void>) | undefined
  let stagingDir: string | undefined
  try {
    if (options.signal?.aborted) throw abortError()
    if (deps.machineSemaphore) {
      releaseMachine = await deps.machineSemaphore.acquire(timeoutMs, options.signal)
    }
    if (options.signal?.aborted) throw abortError()
    const wantsFlags = !!(options.task || options.effort || schema)
    const capabilities =
      wantsFlags && deps.capabilities ? await deps.capabilities(cliPath) : undefined
    const effort = capabilities?.effort
      ? resolveAgyEffort({
          task: options.task,
          effort: options.effort,
          model,
          env: deps.env.GENOFFICE_AGY_EFFORT,
        })
      : undefined
    stagingDir = await deps.makeStagingDir()
    const pathJoin = deps.platform === 'win32' ? win32.join : posix.join
    for (const file of files) await deps.writeFile(pathJoin(stagingDir, file.name), file.bytes)
    let jsonSchemaPath: string | undefined
    if (schema && capabilities?.jsonSchema) {
      jsonSchemaPath = pathJoin(stagingDir, 'agy-response-schema.json')
      await deps.writeFile(jsonSchemaPath, new TextEncoder().encode(schema))
    }
    const args = buildAgyArgs({
      model,
      stagingDir,
      timeoutMs,
      effort,
      jsonSchemaPath,
      conversationId: options.conversationId,
    })
    return await new Promise<AgyRunResult>((resolve, reject) => {
      const child = deps.spawn(cliPath, args, { cwd: stagingDir!, env: { ...deps.env } })
      observeChild(child, 'agy-run', options.reqId)
      let settled = false
      let text = ''
      let lastStep = -1
      let usage: AiTokenUsage | undefined
      let conversationId: string | undefined
      let resultSeen: Extract<AgyEvent, { kind: 'result' }> | undefined
      let stderr = ''
      const decoder = new StringDecoder('utf8')
      let pending = ''
      const startedAt = Date.now()
      const trace: string[] = []
      const withTimeline = (error: Error): Error => {
        error.message += ` (steps=[${trace.join(', ') || 'none'}])`
        return error
      }
      const cleanup = () => {
        clearTimeout(timer)
        clearInterval(heartbeat)
        options.signal?.removeEventListener('abort', onAbort)
      }
      const finish = (action: () => void) => {
        if (settled) return
        settled = true
        cleanup()
        action()
      }
      const fail = (error: Error) =>
        finish(() => {
          deps.killTree(child)
          reject(error)
        })
      const onAbort = () => fail(abortError())
      const timer = setTimeout(() => fail(withTimeline(new AiTimeoutError(timeoutMs))), timeoutMs)
      const heartbeat = setInterval(() => options.onActivity?.(), PING_INTERVAL_MS)
      if (options.signal?.aborted) return fail(abortError())
      options.signal?.addEventListener('abort', onAbort, { once: true })

      const handleLine = (line: string) => {
        const event = parseAgyStreamLine(line)
        if (!event) return
        if (event.kind === 'init' && event.conversationId) conversationId = event.conversationId
        if (event.kind === 'step') {
          if (trace.length < 40)
            trace.push(
              `${Math.round((Date.now() - startedAt) / 1000)}s ${event.stepType}${event.toolName ? `:${event.toolName}` : ''}`,
            )
          options.onStep?.(event)
        }
        if (event.kind === 'text') {
          if (!text) options.onFirstText?.()
          // a new agent_response step (after tool use) starts a new paragraph
          const prefix = text && lastStep !== -1 && event.stepIndex !== lastStep ? '\n\n' : ''
          lastStep = event.stepIndex
          const chunk = prefix + event.text
          if (chunk) {
            text += chunk
            options.onText?.(chunk)
          }
        } else if (event.kind === 'result') {
          resultSeen = event
          conversationId = event.conversationId || conversationId
          if (event.usage) {
            usage = agyUsageToTokenUsage(event.usage)
            options.onUsage?.(usage)
          }
        }
      }
      const feed = (chunk: Buffer) => {
        options.onActivity?.()
        pending += decoder.write(chunk)
        let nl = pending.indexOf('\n')
        while (nl >= 0) {
          handleLine(pending.slice(0, nl))
          pending = pending.slice(nl + 1)
          nl = pending.indexOf('\n')
        }
        if (pending.length > MAX_LINE_CHARS) pending = ''
      }
      child.stdout.on('data', feed)
      // keep the TAIL: the AGY_ERROR line and the print-timeout warning come last
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString('utf8')).slice(-MAX_STDERR_CHARS)
      })
      child.stdin.on('error', () => undefined)
      child.on('error', (error) =>
        fail(new Error(`Could not start Antigravity CLI: ${error.message}`)),
      )
      child.on('close', (code) =>
        finish(() => {
          pending += decoder.end()
          if (pending.trim()) handleLine(pending)
          const partial = text || resultSeen?.response || ''
          // --print-timeout expiry: agy returns what it has, reports SUCCESS and exits 0, with
          // only a stderr warning to tell the two apart
          const truncated = hasAgyPrintTimeoutWarning(stderr)
          const ran = {
            reqId: options.reqId,
            code,
            ms: Date.now() - startedAt,
            steps: trace.length,
          }
          // what the CLI said at the end, cut short (the log redacts secrets and takes paths apart)
          const tail = {
            partialChars: partial.length,
            resultError: (resultSeen?.error ?? '').slice(-200),
            stderrTail: stderr.slice(-300),
          }
          if (truncated && !options.allowPartial) {
            diagHook.warn('ai', 'agy.failed', { ...ran, ...tail, failure: 'print-timeout' })
            reject(withTimeline(agyTruncatedError(partial, code)))
            return
          }
          // exit code 3 = the model or agent failed (possibly after streaming part of an answer)
          if (resultSeen?.ok && code !== 3) {
            diagHook.info('ai', 'agy.run', { ...ran, truncated })
            // some turns carry the text only in the final result
            const full = text || resultSeen.response
            if (!text && resultSeen.response) options.onText?.(resultSeen.response)
            resolve({
              text: full,
              ...(usage ? { usage } : {}),
              ...(conversationId ? { conversationId } : {}),
              ...(resultSeen.deniedActions ? { deniedActions: resultSeen.deniedActions } : {}),
              ...(resultSeen.structured !== undefined ? { structured: resultSeen.structured } : {}),
              ...(truncated ? { truncated: true } : {}),
            })
            return
          }
          const failure = classifyAgyFailure({
            resultError: resultSeen?.error,
            stderr,
            exitCode: code,
            partialText: partial,
          })
          // What the CLI said at the end, so a failure the classifier files under "other" can be read
          // later: the tail of its error and of stderr, cut short (the log redacts what looks like a secret).
          diagHook.warn('ai', 'agy.failed', {
            ...ran,
            ...tail,
            failure: failure.message.slice(0, 120),
          })
          reject(failure)
        }),
      )
      child.stdin.end(buildAgyStdin(options.prompt))
    })
  } finally {
    await releaseMachine?.().catch(() => undefined)
    release()
    if (stagingDir) await deps.removeDir(stagingDir).catch(() => undefined)
  }
}

// ---------------------------------------------------------------------------
// Provider entry points (same shapes as the other transports)
// ---------------------------------------------------------------------------

/**
 * The model a chat turn really uses.
 *  - a model stored in the settings is the person's choice and is sent as-is, even when the CLI
 *    no longer lists it (the UI reports it as unavailable rather than silently swapping it); the one
 *    exception is an id of a retired generation, which becomes its current equivalent (above);
 *  - a first run with nothing stored uses the model the CLI at this path was last seen to offer,
 *    so the command never names an id that executable cannot serve;
 *  - when that CLI answered and has no usable chat model, this throws instead of inventing one.
 * No I/O: the answer comes from the catalog reads already recorded in agy-default.ts.
 */
export function chatModelFor(config: AiProviderConfig): string {
  const stored = normalizeChatModel(config.model)
  // a stored id of a retired generation (gemini-3.x, claude 4.x) is sent as its current equivalent
  // once a catalog read of this CLI has shown that equivalent exists; every other id goes as-is
  if (stored) return remapRetiredAgyModel(stored, config.cliPath)
  const cliPath = typeof config.cliPath === 'string' ? config.cliPath.trim() : ''
  const known = agyChatDefaultRecord(cliPath)
  if (known?.model) return known.model
  if (known && known.verified)
    throw new Error(
      'The Antigravity CLI does not offer a chat model GenOffice can use. Check the Antigravity connection in Settings, or pick another chat provider.',
    )
  return AGY_CHAT_DEFAULT_MODEL
}

/**
 * Streaming turn. With tools, agy answers either as one object under `--json-schema` (default
 * whenever the installed agy has the flag) or through <tool_call> text blocks (agy-tools.ts);
 * see agy-structured-turn.ts. Either way the reply is shown once complete, so a tool request
 * never leaks into the visible text, and each protocol is the retry of the other.
 */
export async function streamAgy(
  config: AiProviderConfig,
  system: string,
  messages: AgentMessage[],
  tools: AgentToolDef[],
  maxTokens: number,
  cb: StreamCallbacks,
  deps?: AgyRunDeps,
): Promise<void> {
  // Snapshot the request before asynchronous capability/path reads and queued turns.
  messages = structuredClone(messages)
  tools = structuredClone(tools)
  const runId = randomUUID()
  const requestId = cb.requestId
  const sessionId = cb.sessionId
  const model = chatModelFor(config)
  const say: AgySay = (activity) =>
    publishAgyActivity({
      runId,
      ...(requestId ? { requestId } : {}),
      ...(sessionId ? { sessionId } : {}),
      at: Date.now(),
      model,
      ...activity,
    })
  say({ phase: 'start' })
  // GenOffice's own tools (create_document, search_knowledge_base, ...) run in the chat's agent
  // loop after this turn returns, not inside agy, so agy reports no step for them. Name them on the
  // strip instead of "done": the run is not finished, the app is now carrying out what was asked.
  const appCalls: AgentToolCall[] = []
  const turnCb: StreamCallbacks = {
    ...cb,
    onToolCall: (call) => {
      appCalls.push(call)
      cb.onToolCall(call)
    },
  }
  try {
    const d = deps ?? realRunDeps
    if (sessionId?.trim()) {
      const key = JSON.stringify([cb.sessionScope ?? 'global', sessionId])
      await agyConversationStore(d).turn(key, async (previous) => {
        const conversation: AgyConversationTurn = { previous }
        const sentHashes = messages.map(agyMessageHash)
        let text = ''
        const calls: AgentToolCall[] = []
        await streamAgyTurn(
          config,
          model,
          system,
          messages,
          tools,
          maxTokens,
          {
            ...turnCb,
            onDelta: (delta) => {
              text += delta
              turnCb.onDelta(delta)
            },
            onToolCall: (call) => {
              calls.push(call)
              turnCb.onToolCall(call)
            },
          },
          deps,
          say,
          conversation,
        )
        if (
          !conversation.conversationId ||
          !agyResumeEnabled(d.env) ||
          messages.some((message) => message.role === 'user' && message.images?.length)
        )
          return
        return {
          id: conversation.conversationId,
          signature: conversation.signature!,
          hashes: [...sentHashes, agyMessageHash({ role: 'assistant', text, toolCalls: calls })],
        }
      })
    } else {
      await streamAgyTurn(config, model, system, messages, tools, maxTokens, turnCb, deps, say)
    }
    if (appCalls.length === 0) {
      say({ phase: 'done' })
    } else {
      // agent loops run a turn's calls in order; each one is a visible step, the last stays shown
      appCalls.forEach((call, i) =>
        say(
          appToolActivity(call, [
            ...messages,
            { role: 'assistant', text: '', toolCalls: appCalls.slice(0, i) },
          ]),
        ),
      )
    }
  } catch (error) {
    say({
      phase: 'error',
      message: error instanceof Error ? error.message.slice(0, 160) : 'failed',
      errorKind: agyErrorKindOf(error) ?? 'unknown',
      ...(error instanceof AgyError && error.resetAt !== undefined
        ? { resetAt: error.resetAt }
        : {}),
    })
    throw error
  }
}

type AgySay = (
  activity: Omit<AgyActivity, 'runId' | 'requestId' | 'sessionId' | 'at' | 'model'>,
) => void

/** first markdown heading of a chunk (`## Lesson goals` -> `Lesson goals`) */
function firstHeading(markdown: unknown): string | undefined {
  if (typeof markdown !== 'string') return undefined
  const match = /^[ \t]{0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/m.exec(markdown)
  return match?.[1]?.trim() || undefined
}

function stringField(input: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = input[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

/**
 * The strip entry for one GenOffice tool call the model asked for. Long documents follow the
 * plan-then-work pattern of agent CLIs (a checklist first, then one item at a time):
 * create_document announces the section titles in `outline`, and each append_to_document is shown
 * as `k/n heading`, k counted from the append calls already made since that create in this
 * conversation (the create itself writes section 1).
 */
export function appToolActivity(
  call: AgentToolCall,
  messages: readonly AgentMessage[],
): { phase: 'tool'; tool: string; target?: string } {
  const input = (call.input ?? {}) as Record<string, unknown>
  let target: string | undefined
  if (call.name === 'append_to_document') {
    let total = 0
    let done = 0
    for (const message of messages) {
      if (message.role !== 'assistant') continue
      for (const prior of message.toolCalls ?? []) {
        if (prior.name === 'create_document') {
          const outline = (prior.input as Record<string, unknown> | undefined)?.outline
          total = Array.isArray(outline) ? outline.length : 0
          done = 1
        } else if (prior.name === 'append_to_document') {
          done++
        }
      }
    }
    const heading = stringField(input, 'heading') ?? firstHeading(input.content)
    const k = Math.max(2, done + 1)
    target =
      total > 1 && k <= total
        ? `${k}/${total}${heading ? ` ${shortTarget(heading)}` : ''}`
        : heading
          ? shortTarget(heading)
          : undefined
  } else {
    const named = stringField(input, 'title', 'query', 'q', 'name')
    const path = stringField(input, 'path')
    target = named ? shortTarget(named) : path ? shortTarget(path, 'path') : undefined
  }
  return { phase: 'tool', tool: call.name, ...(target ? { target } : {}) }
}

/**
 * A path, command or query reduced to one short line for the activity strip. Paths keep only
 * their base name and absolute paths inside a command are cut to theirs, so a full location
 * never reaches the screen.
 */
export function shortTarget(target: string, kind: 'path' | 'text' = 'text'): string {
  let text = target.trim().replace(/\s+/g, ' ')
  if (/^file:\/\//i.test(text)) {
    try {
      text = decodeURIComponent(text.replace(/^file:\/+/i, ''))
    } catch {
      text = text.replace(/^file:\/+/i, '')
    }
  }
  const base = (token: string) =>
    token
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() || token
  if (/[\\/]/.test(text) && (kind === 'path' || !/\s/.test(text))) {
    text = base(text)
  } else {
    text = text.replace(
      /(^|[\s"'=(])((?:[A-Za-z]:[\\/]|\/|~[\\/]|\.{1,2}[\\/])[^\s"'|;&<>)]*)/g,
      (_m, lead: string, path: string) => `${lead}${base(path)}`,
    )
  }
  return text.length > 60 ? `${text.slice(0, 57)}…` : text
}

/**
 * Whether a turn with tools is asked through `--json-schema` or through `<tool_call>` text (see
 * agy-structured-turn.ts). Tests without a capability probe, turns without tools and agy versions
 * without the flag always use the text path.
 */
async function chooseToolProtocol(
  config: AiProviderConfig,
  tools: AgentToolDef[],
  deps: AgyRunDeps | undefined,
): Promise<{ protocol: AgyToolProtocol; schemaSupported: boolean }> {
  const d = deps ?? realRunDeps
  let schemaSupported = false
  if (tools.length && d.capabilities) {
    try {
      const cliPath = await resolveAgyCliPath(config.cliPath, d)
      schemaSupported = (await d.capabilities(cliPath)).jsonSchema
    } catch {
      // runAgy reports an unusable executable with a proper message
    }
  }
  const protocol = resolveAgyToolProtocol({
    hasTools: tools.length > 0,
    schemaSupported,
    override: d.env.GENOFFICE_AGY_TOOL_MODE,
  })
  return { protocol, schemaSupported }
}

async function streamAgyTurn(
  config: AiProviderConfig,
  model: string,
  system: string,
  messages: AgentMessage[],
  tools: AgentToolDef[],
  _maxTokens: number,
  cb: StreamCallbacks,
  deps: AgyRunDeps | undefined,
  say: AgySay,
  conversation?: AgyConversationTurn,
): Promise<void> {
  const known: ReadonlySet<string> = new Set(tools.map((t) => t.name))
  const { protocol, schemaSupported } = await chooseToolProtocol(config, tools, deps)
  const schema = protocol === 'schema' ? agyToolTurnSchema(tools) : undefined
  const plan = buildAgyPrompt(system, messages, tools, protocol)
  const d = deps ?? realRunDeps
  const cliPath = await resolveAgyCliPath(config.cliPath, d)
  const signature = agyHash({
    system,
    tools,
    model,
    protocol,
    cliPath,
    effort: d.env.GENOFFICE_AGY_EFFORT,
  })
  const previous = conversation?.previous
  let resume =
    agyResumeEnabled(d.env) &&
    previous?.signature === signature &&
    agyAppendOnly(messages, previous.hashes)
      ? previous
      : undefined
  const delta = resume ? renderCausalMessages(messages.slice(resume.hashes.length)) : ''
  if (delta.length > AGY_MAX_PROMPT_CHARS) resume = undefined
  if (conversation) conversation.signature = signature
  const deadline = Date.now() + AGY_REQUEST_TIMEOUT_MS
  const run = async (
    prompt: AgyPromptPlan,
    timeoutMs: number,
    jsonSchema?: Record<string, unknown>,
    conversationId?: string,
  ) => {
    const result = await runAgy(
      {
        onStep: (step) => {
          if (step.stepType === 'tool' && step.toolName) {
            say({
              phase: 'tool',
              tool: step.toolName,
              ...(step.toolTarget
                ? { target: shortTarget(step.toolTarget, step.toolTargetKind) }
                : {}),
              ...(step.state === 'DONE' && step.durationSeconds !== undefined
                ? { stepSeconds: step.durationSeconds }
                : {}),
            })
          } else if (step.stepType === 'agent_response' && step.thinkingTokens) {
            say({
              phase: 'thinking',
              thinkingTokens: step.thinkingTokens,
              ...(step.durationSeconds !== undefined ? { stepSeconds: step.durationSeconds } : {}),
            })
          }
        },
        onFirstText: () => say({ phase: 'writing' }),
        cliPath,
        model,
        ...(cb.requestId ? { reqId: cb.requestId } : {}),
        ...(conversationId ? { conversationId } : {}),
        prompt: prompt.prompt,
        files: prompt.files,
        signal: cb.signal,
        timeoutMs,
        task: 'chat',
        ...(jsonSchema ? { jsonSchema } : {}),
        ...(tools.length || conversationId ? {} : { onText: cb.onDelta }),
        ...(cb.onUsage ? { onUsage: cb.onUsage } : {}),
        ...(cb.onActivity ? { onActivity: cb.onActivity } : {}),
      },
      deps,
    )
    // A rejected resume may have streamed partial prose. Publish only its successful result.
    if (!tools.length && conversationId && result.text) cb.onDelta(result.text)
    return result
  }

  let attempts = 1

  /** Hand a finished turn (visible text plus tool calls) to the caller. */
  const deliver = (
    text: string,
    calls: AgentToolCall[],
    reason: 'cli_result' | 'malformed_host_tool_call',
  ): void => {
    if (!text && calls.length === 0) {
      reportAgyDiagnostic(cb, {
        provider: 'agy',
        status: 'failure',
        reason: 'cli_result',
        attempts,
      })
      throw new Error('Antigravity CLI returned no content')
    }
    if (text) cb.onDelta(text)
    for (const call of calls) cb.onToolCall(call)
    reportAgyDiagnostic(cb, {
      provider: 'agy',
      status: 'success',
      reason,
      attempts,
      toolCallCount: calls.length,
    })
    cb.onStopReason?.(calls.length ? 'tool_use' : 'end_turn')
  }

  if (
    isResidentEligible({
      sessionId: cb.sessionId,
      tools,
      protocol,
      messages,
    })
  ) {
    try {
      const turn = await agyResidentManager.executeTurn({
        // the model resolved for this turn, so a resident worker never runs a different one
        config: { ...config, model },
        system,
        messages,
        tools,
        cb,
        deps: d,
        say,
      })
      deliver(turn.text, turn.calls, 'cli_result')
      return
    } catch (error) {
      if (!isAbortError(error)) {
        reportAgyDiagnostic(cb, {
          provider: 'agy',
          status: 'failure',
          reason: 'cli_result',
          attempts,
        })
      }
      throw error
    }
  }

  let result: AgyRunResult

  const retryMalformedNativeCall = async (): Promise<AgyRunResult> => {
    if (conversation) conversation.conversationId = undefined
    reportAgyDiagnostic(cb, {
      provider: 'agy',
      status: 'retry',
      reason: 'malformed_native_call',
      attempts,
    })
    if (cb.signal.aborted) throw abortError()
    const remainingMs = deadline - Date.now()
    if (remainingMs <= 0) {
      reportAgyDiagnostic(cb, {
        provider: 'agy',
        status: 'failure',
        reason: 'malformed_native_call',
        attempts,
      })
      throw new AiTimeoutError(AGY_REQUEST_TIMEOUT_MS)
    }
    attempts++
    const retryPlan = buildAgyPrompt(
      [system, protocol === 'schema' ? AGY_SCHEMA_NATIVE_RETRY_NOTE : AGY_TOOLS_RETRY_NOTE]
        .filter(Boolean)
        .join('\n\n'),
      messages,
      tools,
      protocol,
    )
    let retried: AgyRunResult
    try {
      retried = await run(retryPlan, remainingMs, schema)
    } catch (error) {
      const stillMalformed = isMalformedNativeFunctionCall(error)
      if (!isAbortError(error))
        reportAgyDiagnostic(cb, {
          provider: 'agy',
          status: 'failure',
          reason: stillMalformed ? 'malformed_native_call' : 'cli_result',
          attempts,
        })
      if (stillMalformed) {
        throw new Error(
          'Antigravity could not format a GenOffice tool request after one retry. Retry the document action; no host tool was run.',
          { cause: error },
        )
      }
      throw error
    }
    if (isMalformedNativeFunctionCall(retried.text)) {
      reportAgyDiagnostic(cb, {
        provider: 'agy',
        status: 'failure',
        reason: 'malformed_native_call',
        attempts,
      })
      throw new Error(
        'Antigravity could not format a GenOffice tool request after one retry. Retry the document action; no host tool was run.',
      )
    }
    return retried
  }

  /**
   * One more try, asked the other way, after the first protocol produced nothing readable: a
   * text turn is repeated under `--json-schema` (agy validates the shape itself), a schema turn is
   * repeated as plain `<tool_call>` text. Null when it also fails, or when there is no time left
   * or no `--json-schema` to ask with.
   */
  const retryOtherProtocol = async (): Promise<StructuredToolTurn | null> => {
    if (conversation) conversation.conversationId = undefined
    if (cb.signal.aborted) throw abortError()
    const remainingMs = deadline - Date.now()
    if (remainingMs <= 0) return null
    if (protocol === 'text' && !schemaSupported) return null
    reportAgyDiagnostic(cb, {
      provider: 'agy',
      status: 'retry',
      reason: 'malformed_host_tool_call',
      attempts,
    })
    attempts++
    try {
      if (protocol === 'text') {
        const retryPlan = buildAgyPrompt(
          [system, AGY_STRUCTURED_RETRY_NOTE].filter(Boolean).join('\n\n'),
          messages,
          tools,
          'schema',
        )
        const retried = await run(retryPlan, remainingMs, agyToolTurnSchema(tools))
        const structured = readStructuredToolTurn(retried.structured, known)
        if (structured) return structured
        if (retried.structured === undefined) {
          const fromText = readAgyTurnFromText(retried.text, known)
          if (fromText.kind === 'valid') return fromText.turn
        }
        return null
      }
      const retryPlan = buildAgyPrompt(
        [system, AGY_TEXT_RETRY_NOTE].filter(Boolean).join('\n\n'),
        messages,
        tools,
        'text',
      )
      const retried = await run(retryPlan, remainingMs)
      const fromText = readAgyTurnFromText(retried.text, known)
      if (fromText.kind === 'valid') return fromText.turn
      if (fromText.kind === 'prose') {
        return { text: fromText.text, calls: [] }
      }
      return null
    } catch (error) {
      if (isAbortError(error)) throw error
      return null
    }
  }

  const withIds = (calls: StructuredToolTurn['calls']): AgentToolCall[] =>
    calls.map((call, index) => ({ id: agyCallId(index), name: call.name, input: call.input }))
  const unreadable = (detail: string): never => {
    reportAgyDiagnostic(cb, {
      provider: 'agy',
      status: 'failure',
      reason: 'malformed_host_tool_call',
      attempts,
    })
    throw new Error(`${detail} No host tool was run; retry the document action.`)
  }

  try {
    try {
      result = await run(
        resume ? { prompt: delta, files: [] } : plan,
        AGY_REQUEST_TIMEOUT_MS,
        schema,
        resume?.id,
      )
    } catch (error) {
      if (!resume || cb.signal.aborted || !agyConversationError(error)) throw error
      if (Date.now() >= deadline) throw error
      attempts++
      result = await run(plan, Math.max(1, deadline - Date.now()), schema)
    }
    if (conversation) conversation.conversationId = result.conversationId
  } catch (error) {
    if (tools.length && isMalformedNativeFunctionCall(error)) {
      result = await retryMalformedNativeCall()
    } else {
      if (!isAbortError(error))
        reportAgyDiagnostic(cb, {
          provider: 'agy',
          status: 'failure',
          reason: 'cli_result',
          attempts,
        })
      throw error
    }
  }

  if (tools.length && isMalformedNativeFunctionCall(result.text)) {
    result = await retryMalformedNativeCall()
  }
  if (tools.length && protocol === 'schema') {
    if (hasAgyToolEnvelopeInText(result.structured, known)) {
      return unreadable(
        'Antigravity placed a host-tool response in visible text; no embedded action was executed.',
      )
    }
    const structured = readStructuredToolTurn(result.structured, known)
    if (structured) return deliver(structured.text, withIds(structured.calls), 'cli_result')
    // No usable native object. When result.structured is undefined (e.g. CLI returned serialized
    // JSON response without structured_output), recover the turn via readAgyTurnFromText.
    if (result.structured === undefined) {
      const fromText = readAgyTurnFromText(result.text, known)
      if (fromText.kind === 'valid') {
        return deliver(fromText.turn.text, withIds(fromText.turn.calls), 'cli_result')
      }
      if (fromText.kind === 'malformed') {
        const retried = await retryOtherProtocol()
        if (retried)
          return deliver(retried.text, withIds(retried.calls), 'malformed_host_tool_call')
        return unreadable(
          `Antigravity returned a malformed GenOffice tool request: ${fromText.reason}`,
        )
      }
      // fromText.kind === 'prose'
      if (fromText.text.trim()) {
        return deliver(fromText.text, [], 'cli_result')
      }
    }
    const retried = await retryOtherProtocol()
    if (retried) return deliver(retried.text, withIds(retried.calls), 'malformed_host_tool_call')
    return unreadable('Antigravity returned a GenOffice tool request that could not be read.')
  }
  if (!result.text.trim()) {
    reportAgyDiagnostic(cb, {
      provider: 'agy',
      status: 'failure',
      reason: 'cli_result',
      attempts,
    })
    throw new Error('Antigravity CLI returned no content')
  }
  if (tools.length) {
    const fromText = readAgyTurnFromText(result.text, known)
    if (fromText.kind === 'valid') {
      return deliver(fromText.turn.text, withIds(fromText.turn.calls), 'cli_result')
    }
    if (fromText.kind === 'malformed') {
      const retried = await retryOtherProtocol()
      if (retried) return deliver(retried.text, withIds(retried.calls), 'malformed_host_tool_call')
      return unreadable(
        `Antigravity returned a malformed GenOffice tool request: ${fromText.reason}`,
      )
    }
    // fromText.kind === 'prose'
    return deliver(fromText.text, [], 'cli_result')
  }
  reportAgyDiagnostic(cb, {
    provider: 'agy',
    status: 'success',
    reason: 'cli_result',
    attempts,
    toolCallCount: 0,
  })
  cb.onStopReason?.('end_turn')
}

/** One-shot text chat (settings test, summaries). */
export async function chatAgy(
  config: AiProviderConfig,
  system: string,
  user: string,
  signal?: AbortSignal,
  deps?: AgyRunDeps,
): Promise<AiChatResponse> {
  try {
    const plan = buildAgyPrompt(system, [{ role: 'user', text: user }])
    const result = await runAgy(
      {
        cliPath: config.cliPath,
        model: chatModelFor(config),
        prompt: plan.prompt,
        signal,
        task: 'chat',
      },
      deps,
    )
    return result.text.trim()
      ? { ok: true, content: result.text }
      : { ok: false, error: 'Antigravity CLI returned no content' }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/** Image understanding through agy (media analysis provider): images are staged next to the prompt. */
export async function analyzeImagesWithAgy(
  input: {
    cliPath?: string | undefined
    model?: string | undefined
    prompt: string
    images: AgentImage[]
    signal?: AbortSignal | undefined
  },
  deps?: AgyRunDeps,
): Promise<string> {
  const plan = buildAgyPrompt('', [{ role: 'user', text: input.prompt, images: input.images }])
  const result = await runAgy(
    {
      cliPath: input.cliPath,
      model: input.model?.trim() || AGY_DEFAULT_MODEL,
      prompt: plan.prompt,
      files: plan.files,
      signal: input.signal,
      task: 'media',
    },
    deps,
  )
  return result.text
}

// ---------------------------------------------------------------------------
// Model catalog
// ---------------------------------------------------------------------------

export interface AgyModelCatalog extends CodexModelCatalog {
  /** present when `agy models` could not run; the picker keeps its previous list */
  error?: string
}

export interface AgyModelsDeps extends AgyFsDeps {
  /** run `agy models`, resolving with stdout (stderr noise ignored) */
  run(cliPath: string, signal: AbortSignal): Promise<string>
  now(): number
}

const realModelsDeps: AgyModelsDeps = {
  ...realFsDeps,
  now: () => Date.now(),
  run: (cliPath, signal) =>
    new Promise<string>((resolve, reject) => {
      const child = spawn(cliPath, ['models'], {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      observeChild(child, 'agy-models')
      let out = ''
      let err = ''
      child.stdout.on('data', (c: Buffer) => {
        if (out.length < 200_000) out += c.toString('utf8')
      })
      child.stderr.on('data', (c: Buffer) => {
        if (err.length < MAX_STDERR_CHARS) err += c.toString('utf8')
      })
      const onAbort = () => {
        child.kill()
        reject(abortError())
      }
      signal.addEventListener('abort', onAbort, { once: true })
      child.on('error', (e) => reject(e))
      child.on('close', (code) => {
        signal.removeEventListener('abort', onAbort)
        if (code === 0) resolve(out)
        else reject(new Error(cleanAgyError(err || out) || `agy models exited with code ${code}`))
      })
    }),
}

/**
 * Catalog reads are keyed by the resolved executable. `startedAt` is when the read began, so a
 * read that began earlier can never overwrite a newer catalog that already landed.
 */
const modelsCache = new Map<string, { at: number; startedAt: number; models: string[] }>()
/** one in-flight `agy models` per executable: two simultaneous probes would race to the cache */
const modelsInflight = new Map<string, Promise<AgyModelCatalog>>()
/**
 * The last catalog read, however old, keyed by the CLI path as the person configured it ('' =
 * auto-detect). Synchronous to read, so code that cannot wait for `agy models` (building the
 * arguments of a run) can still ask what the CLI offered the last time it answered.
 */
const knownModels = new Map<string, string[]>()

export function clearAgyModelsCache(): void {
  modelsCache.clear()
  modelsInflight.clear()
  knownModels.clear()
  remapLogged.clear()
}

/** What the CLI at `cliPath` last listed, or undefined when no read has succeeded. No I/O. */
export function knownAgyModels(cliPath?: string): readonly string[] | undefined {
  return knownModels.get(typeof cliPath === 'string' ? cliPath.trim() : '')
}

const remapLogged = new Set<string>()

function logRemap(from: string, to: string): void {
  const pair = `${from}>${to}`
  if (remapLogged.has(pair)) return
  remapLogged.add(pair)
  diagHook.info('ai', 'agy.model-remapped', { from, to })
}

/**
 * The id to send for `model`, judged against the last catalog read of this CLI (no I/O, no
 * waiting: with no read yet the id goes as stored):
 *  - an id the CLI lists, or one nothing is known about, goes unchanged;
 *  - an id of a retired generation (Gemini 3.x, Claude 4.x) becomes its current equivalent when
 *    the catalog lists one (migrateAgyModelId);
 *  - with `defaults`, one of this app's own preferred ids (the chat, OCR and background defaults)
 *    that this CLI does not list becomes the nearest model it does list (pickAgyModel), and when
 *    the CLI lists nothing usable at all this throws a plain error instead of naming an id the CLI
 *    cannot serve.
 * Each change is logged once per pair and process.
 */
export function remapRetiredAgyModel(
  model: string,
  cliPath?: string,
  options: { defaults?: boolean } = {},
): string {
  const known = knownAgyModels(cliPath)
  if (!known || known.length === 0 || known.includes(model)) return model
  const migrated = migrateAgyModelId(model, known)
  if (migrated) {
    logRemap(model, migrated)
    return migrated
  }
  if (options.defaults) {
    for (const role of ['background', 'ocr', 'chat'] as const) {
      if (model !== agyPreferredModel(role)) continue
      const pick = pickAgyModel(role, known)
      if (!pick)
        throw new Error(
          'The Antigravity CLI lists no Gemini model GenOffice can use. Check the Antigravity connection in Settings.',
        )
      logRemap(model, pick.model)
      return pick.model
    }
  }
  return model
}

export interface AgyListOptions {
  /** read again even when the cached answer is fresh */
  force?: boolean
  /**
   * Answer from the last read at once, however old, and refresh in the background. The first call
   * for an executable (nothing cached) still waits for the read. For callers that must not make a
   * window wait the 9-14 s a cold `agy models` takes just because the 3-minute cache expired.
   */
  staleOk?: boolean
  /** with `staleOk`: called with the answer of the background refresh once it lands */
  onRefreshed?: (catalog: AgyModelCatalog) => void
}

/** `agy models`, cached for a few minutes. Never throws: failures come back as `error`. */
export async function listAgyModels(
  cliPath?: string,
  deps: AgyModelsDeps = realModelsDeps,
  options: AgyListOptions = {},
): Promise<AgyModelCatalog> {
  try {
    const resolved = await resolveAgyCliPath(cliPath, deps)
    const cached = modelsCache.get(resolved)
    if (!options.force && cached && deps.now() - cached.at < AGY_MODELS_CACHE_MS) {
      return catalogOf(cached.models)
    }
    if (!options.force && options.staleOk && cached) {
      // the refresh joins an in-flight read when there is one, so repeated calls spawn one agy
      const refresh = listAgyModels(cliPath, deps, { force: true })
      if (options.onRefreshed) void refresh.then(options.onRefreshed, () => undefined)
      else void refresh.catch(() => undefined)
      return catalogOf(cached.models)
    }
    const pending = modelsInflight.get(resolved)
    if (pending) return pending
    const startedAt = deps.now()
    const read = (async (): Promise<AgyModelCatalog> => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), AGY_MODELS_TIMEOUT_MS)
      let output: string
      try {
        output = await deps.run(resolved, controller.signal)
      } finally {
        clearTimeout(timer)
      }
      const models = parseAgyModels(output)
      if (models.length === 0)
        throw new Error('Antigravity CLI returned no models. Are you signed in?')
      const existing = modelsCache.get(resolved)
      // an older probe finishing later must not replace a newer catalog
      if (!existing || existing.startedAt <= startedAt) {
        modelsCache.set(resolved, { at: deps.now(), startedAt, models })
        knownModels.set(typeof cliPath === 'string' ? cliPath.trim() : '', models)
      }
      // every successful catalog read refreshes the first-run chat model for the configured path
      recordAgyChatDefault(cliPath, { models }, deps.now())
      return catalogOf(models)
    })()
    modelsInflight.set(resolved, read)
    try {
      return await read
    } finally {
      if (modelsInflight.get(resolved) === read) modelsInflight.delete(resolved)
    }
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError'
    recordAgyChatDefault(
      cliPath,
      { models: [], error: aborted ? 'timeout' : 'catalog read failed' },
      deps.now(),
    )
    return {
      models: [],
      defaultModel: '',
      error: aborted
        ? 'Timed out waiting for `agy models`'
        : error instanceof Error
          ? error.message
          : String(error),
    }
  }
}

function catalogOf(models: string[]): AgyModelCatalog {
  return {
    models,
    // what the CLI can actually serve, never a hardcoded id it did not report
    defaultModel: firstRunChatModel({ models }) ?? models[0] ?? '',
  }
}

/** IPC-facing wrapper: `input` is the renderer's `{ cliPath? }`-shaped config, which is untrusted. */
export function listAgyModelsForIpc(input: unknown): Promise<AgyModelCatalog> {
  const raw = input !== null && typeof input === 'object' ? (input as { cliPath?: unknown }) : {}
  return listAgyModels(
    typeof raw.cliPath === 'string' ? raw.cliPath.trim() : undefined,
    undefined,
    {
      force: true,
    },
  )
}

/** unique id helper kept exported for tests that need deterministic staging names */
export const agyRequestId = (): string => randomUUID()
