import { app, utilityProcess } from 'electron'
import { freemem } from 'node:os'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  LocalLlmClient,
  LocalLlmError,
  LFM_MANIFEST,
  localErrorText,
  localOptions,
  type HostProcess,
  type LocalChatRequest,
  type LocalOptions,
} from '@genoffice/local-llm'
import type { BackendInfo, HostEvent } from '@genoffice/local-llm/protocol'
import { setLocalChatTransport } from '@genoffice/ai-provider/local'
import { setLocalChatLanguage } from '@genoffice/ai-provider/local-copy'
import { normalizeLang, type Lang } from '@genoffice/i18n'
import { atomicWriteFile } from './atomic-write'

let initialized = false
let client: LocalLlmClient | undefined
let signature = ''
let resolver: (() => Promise<string>) | undefined
let onFailure: ((error: unknown) => Promise<void>) | undefined
let backend: BackendInfo | undefined

/** The backend the native host really opened for the loaded model; absent while none is loaded. */
export function localChatBackend(): BackendInfo | undefined {
  return client && client.state !== 'STOPPED' ? backend : undefined
}

/** Whitelist OS essentials; cloud credentials and application secrets are never inherited. */
export function nativeHostEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const key of [
    'PATH',
    'Path',
    'SystemRoot',
    'WINDIR',
    'TEMP',
    'TMP',
    'HOME',
    'USERPROFILE',
    'LOCALAPPDATA',
    'APPDATA',
    'LANG',
  ])
    if (process.env[key]) env[key] = process.env[key]
  return env
}

// ---------------------------------------------------------------------------------------------
// prewarm: evaluate the stable prompt prefix before the first question
// ---------------------------------------------------------------------------------------------

/** Free RAM the machine must have before the model is loaded on its own initiative. */
const PREWARM_MIN_FREE_BYTES = 4 * 1024 ** 3
const PREWARM_DELAY_MS = 6000
const PREFIX_FILE = 'local-chat-prefix.json'

interface SavedPrefix {
  v: 1
  modelPath: string
  options: LocalOptions
  system: string
  tools: LocalChatRequest['tools']
}
let prewarmGate: (() => Promise<boolean>) | undefined
let prefixPath: string | undefined
let savedKey = ''
let prewarmRun: { controller: AbortController; done: Promise<void> } | undefined

const TODAY_LINE = /^Today's date is \d{4}-\d{2}-\d{2}; the current year is \d{4}\./
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** The loop starts every system prompt with today's date: a saved prefix must carry today's. */
function withToday(system: string, now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  return system.replace(
    TODAY_LINE,
    `Today's date is ${date}; the current year is ${now.getFullYear()}.`,
  )
}

/** Remember the prefix of the last default request so the next session can start from it. */
async function savePrefix(
  modelPath: string,
  options: LocalOptions,
  request: LocalChatRequest,
): Promise<void> {
  if (!prefixPath || request.prefix !== 'default' || request.tools.length === 0) return
  const system = request.system.replace(
    TODAY_LINE,
    "Today's date is 0000-00-00; the current year is 0000.",
  )
  const key = JSON.stringify({ modelPath, options, system, tools: request.tools })
  if (key === savedKey) return
  savedKey = key
  const saved: SavedPrefix = {
    v: 1,
    modelPath,
    options,
    system: request.system,
    tools: request.tools,
  }
  await atomicWriteFile(prefixPath, Buffer.from(JSON.stringify(saved), 'utf8')).catch(() => {})
}

async function readPrefix(): Promise<SavedPrefix | undefined> {
  if (!prefixPath) return undefined
  try {
    const saved = JSON.parse(await readFile(prefixPath, 'utf8')) as SavedPrefix
    return saved.v === 1 && typeof saved.system === 'string' && Array.isArray(saved.tools)
      ? saved
      : undefined
  } catch {
    return undefined
  }
}

/** A real request outranks a prewarm: stop it (never in the middle of loading the model). */
async function stopPrewarm(): Promise<void> {
  const run = prewarmRun
  if (!run) return
  // aborting while the model loads would kill the host and the request would load it all over again
  for (let waited = 0; client?.state === 'STARTING' && waited < 60_000; waited += 25)
    await sleep(25)
  run.controller.abort()
  await run.done
}

function spawnClient(modelPath: string, options: LocalOptions): LocalLlmClient {
  // Host is emitted beside each application's main entry by electron-vite.
  const hostPath = join(__dirname, 'local-llm-host.mjs').replace(
    /app\.asar([\\/])/,
    'app.asar.unpacked$1',
  )
  return new LocalLlmClient(
    () => {
      const child = utilityProcess.fork(hostPath, [], {
        serviceName: 'GenOffice Local Chat',
        stdio: 'pipe',
        env: nativeHostEnvironment(),
      })
      // An unread pipe fills up and blocks the host; keep the tail for the crash log.
      let tail = ''
      child.stdout?.resume()
      child.stderr?.on('data', (chunk: Buffer) => {
        tail = (tail + chunk.toString('utf8')).slice(-4000)
      })
      // the host reports the backend it opened with the status of a loaded model
      child.on('message', (event: HostEvent) => {
        if (event.type === 'status' && event.loaded) backend = event.backend
        else if (event.type === 'status' && !event.loaded) backend = undefined
      })
      child.on('exit', (code) => {
        backend = undefined
        if (code) console.error(`[local-chat] native host exited (${code}): ${tail.trim()}`)
      })
      return child as unknown as HostProcess
    },
    modelPath,
    options,
  )
}

/** Evaluates the saved prefix in the background when the machine is idle enough. Best effort. */
async function prewarm(): Promise<void> {
  if (prewarmRun || !resolver || !prewarmGate) return
  try {
    if (!(await prewarmGate())) return
    const saved = await readPrefix()
    if (!saved || saved.options.prewarm === false || saved.options.toolRouting === false) return
    if (freemem() < PREWARM_MIN_FREE_BYTES) return
    if (client?.state === 'BUSY' || client?.state === 'STARTING') return
    const modelPath = await resolver()
    const options = localOptions(saved.options)
    const key = JSON.stringify({ modelPath, options })
    if (key !== signature || !client) {
      await client?.shutdown()
      client = spawnClient(modelPath, options)
      signature = key
    }
    const active = client
    const controller = new AbortController()
    const request: LocalChatRequest = {
      system: withToday(saved.system),
      messages: [],
      tools: saved.tools,
      maxTokens: 1,
      prewarm: true,
    }
    const run = {
      controller,
      done: active
        .chat(request, () => {}, controller.signal)
        .catch(() => {})
        .finally(() => {
          if (prewarmRun === run) prewarmRun = undefined
        }),
    }
    prewarmRun = run
  } catch {
    // no model yet, not enough memory, aborted: the first question simply starts cold
  }
}

export function registerLocalChat(
  resolveModel?: () => Promise<string>,
  handleFailure?: (error: unknown) => Promise<void>,
  language?: () => Lang,
  /** Home chat only: pre-evaluate the prompt prefix once `gate` says the local model is in use. */
  prewarmWhen?: () => Promise<boolean>,
): void {
  if (resolveModel) resolver = resolveModel
  if (handleFailure) onFailure = handleFailure
  if (language) setLocalChatLanguage(language)
  else if (!initialized) setLocalChatLanguage(() => normalizeLang(app.getLocale()))
  if (initialized) return
  initialized = true
  if (prewarmWhen) {
    prewarmGate = prewarmWhen
    prefixPath = join(app.getPath('userData'), PREFIX_FILE)
    const timer = setTimeout(() => void prewarm(), PREWARM_DELAY_MS)
    timer.unref?.()
  }
  setLocalChatTransport(async (config, request, event, signal) => {
    signal.throwIfAborted()
    const modelPath = resolver
      ? await resolver()
      : join(app.getPath('userData'), 'models', LFM_MANIFEST.id, LFM_MANIFEST.files[0].path)
    const options = localOptions(config.local)
    const key = JSON.stringify({ modelPath, options })
    await stopPrewarm()
    if (key !== signature || !client) {
      if (client?.state === 'BUSY' || client?.state === 'STARTING')
        throw new LocalLlmError(
          'BUSY',
          localErrorText('BUSY', 'Local model is busy; retry after the current request'),
        )
      await client?.shutdown()
      client = spawnClient(modelPath, options)
      signature = key
    }
    try {
      await client.chat(request, event, signal)
      void savePrefix(modelPath, options, request)
    } catch (error) {
      await onFailure?.(error)
      throw error
    }
  })
  let quitting = false
  app.on('will-quit', (event) => {
    if (quitting || !client || client.state === 'STOPPED') return
    event.preventDefault()
    quitting = true
    void shutdownLocalChat().finally(() => app.quit())
  })
}

export async function shutdownLocalChat(): Promise<void> {
  const previous = client
  await previous?.shutdown()
  if (client === previous) {
    client = undefined
    signature = ''
  }
}
