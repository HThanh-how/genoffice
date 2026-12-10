import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const state = vi.hoisted(() => ({
  userData: '',
  free: 8 * 1024 ** 3,
  /** every LocalLlmClient.chat call, newest last */
  chats: [] as {
    request: {
      system: string
      messages: unknown[]
      tools: unknown[]
      prewarm?: boolean
      prefix?: string
    }
    signal: AbortSignal
  }[],
  clientState: 'IDLE' as string,
  /** how a prewarm chat behaves: resolves when its signal aborts, unless told otherwise */
  prewarmEnds: 'on-abort' as 'on-abort' | 'now',
  transport: undefined as undefined | ((...args: unknown[]) => Promise<void>),
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => state.userData,
    getLocale: () => 'en',
    on: () => {},
  },
  utilityProcess: { fork: vi.fn() },
}))
vi.mock('node:os', async (original) => ({
  ...(await original<object>()),
  freemem: () => state.free,
}))
vi.mock('@genoffice/ai-provider/local', () => ({
  setLocalChatTransport: (fn: (...args: unknown[]) => Promise<void>) => {
    state.transport = fn
  },
}))
vi.mock('@genoffice/ai-provider/local-copy', () => ({ setLocalChatLanguage: () => {} }))
vi.mock('@genoffice/local-llm', async (original) => ({
  ...(await original<object>()),
  LocalLlmClient: class {
    get state() {
      return state.clientState
    }
    async chat(
      request: (typeof state.chats)[number]['request'],
      _event: unknown,
      signal: AbortSignal,
    ) {
      state.chats.push({ request, signal })
      if (!request.prewarm || state.prewarmEnds === 'now') return
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
      throw new Error('aborted')
    }
    async shutdown() {}
  },
}))

const defaultTools = [
  { name: 'search_knowledge_base', description: 'x', inputSchema: { type: 'object' } },
]
const request = (system: string) => ({
  system,
  messages: [{ role: 'user', text: 'tìm file' }],
  tools: defaultTools,
  maxTokens: 64,
  prefix: 'default' as const,
})
const today = () => {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}
const SYSTEM = "Today's date is 2020-01-02; the current year is 2020.\n\n## Knowledge base\nUse it."
const config = { local: {} }

async function load(gate: () => Promise<boolean> = async () => true) {
  vi.resetModules()
  const mod = await import('../src/local-chat')
  mod.registerLocalChat(
    async () => '/models/model.gguf',
    undefined,
    () => 'en',
    gate,
  )
  return mod
}
const callTransport = (system: string, signal = new AbortController().signal) =>
  state.transport!(config, request(system), () => {}, signal)

beforeEach(async () => {
  state.userData = await mkdtemp(join(tmpdir(), 'lc-prewarm-'))
  state.free = 8 * 1024 ** 3
  state.chats = []
  state.clientState = 'IDLE'
  state.prewarmEnds = 'on-abort'
  state.transport = undefined
  vi.useFakeTimers({ toFake: ['setTimeout'] })
})
afterEach(async () => {
  vi.useRealTimers()
  await rm(state.userData, { recursive: true, force: true })
})

const prefixFile = () => join(state.userData, 'local-chat-prefix.json')
const savedPrefix = async () => JSON.parse(await readFile(prefixFile(), 'utf8'))

describe('local chat prewarm', () => {
  it('remembers the prefix of a default request after it succeeds', async () => {
    await load()
    await callTransport(SYSTEM)
    await vi.waitFor(async () => expect((await savedPrefix()).system).toBe(SYSTEM))
    const saved = await savedPrefix()
    expect(saved.tools).toEqual(defaultTools)
    expect(saved.options).toMatchObject({ toolRouting: true, prewarm: true })
    expect(JSON.stringify(saved)).not.toContain('tìm file')
  })

  it('does not save requests that are not the default prefix', async () => {
    await load()
    await state.transport!(
      config,
      { ...request(SYSTEM), prefix: undefined },
      () => {},
      new AbortController().signal,
    )
    await state.transport!(
      config,
      { ...request(SYSTEM), tools: [] },
      () => {},
      new AbortController().signal,
    )
    await expect(readFile(prefixFile(), 'utf8')).rejects.toThrow()
  })

  it('prewarms the saved prefix after the startup delay, with today’s date and no messages', async () => {
    await writeFile(
      prefixFile(),
      JSON.stringify({
        v: 1,
        modelPath: '/models/model.gguf',
        options: { toolRouting: true, prewarm: true },
        system: SYSTEM,
        tools: defaultTools,
      }),
    )
    await load()
    expect(state.chats).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(6100)
    await vi.waitFor(() => expect(state.chats).toHaveLength(1))
    const [{ request: warm }] = state.chats
    expect(warm.prewarm).toBe(true)
    expect(warm.messages).toEqual([])
    expect(warm.tools).toEqual(defaultTools)
    expect(warm.system).toContain(`Today's date is ${today()};`)
    expect(warm.system).toContain('## Knowledge base')
  })

  it.each([
    ['the local model is not the active provider', async () => false, 8, {}],
    ['there is not enough free memory', async () => true, 2, {}],
    ['the person switched prewarm off', async () => true, 8, { prewarm: false }],
    ['routing is off (the prefix would not match)', async () => true, 8, { toolRouting: false }],
  ])('does not prewarm when %s', async (_name, gate, freeGiB, options) => {
    state.free = freeGiB * 1024 ** 3
    await writeFile(
      prefixFile(),
      JSON.stringify({ v: 1, modelPath: '/m', options, system: SYSTEM, tools: defaultTools }),
    )
    await load(gate)
    await vi.advanceTimersByTimeAsync(6100)
    await vi.advanceTimersByTimeAsync(10)
    expect(state.chats).toHaveLength(0)
  })

  it('does nothing without a saved prefix or with a damaged file', async () => {
    await load()
    await vi.advanceTimersByTimeAsync(6100)
    expect(state.chats).toHaveLength(0)
    await writeFile(prefixFile(), '{not json')
    await vi.advanceTimersByTimeAsync(10)
    expect(state.chats).toHaveLength(0)
  })

  it('stops a running prewarm before the real request starts and waits for it', async () => {
    await writeFile(
      prefixFile(),
      JSON.stringify({
        v: 1,
        modelPath: '/models/model.gguf',
        options: {},
        system: SYSTEM,
        tools: defaultTools,
      }),
    )
    await load()
    await vi.advanceTimersByTimeAsync(6100)
    await vi.waitFor(() => expect(state.chats).toHaveLength(1))
    const warm = state.chats[0]!
    expect(warm.signal.aborted).toBe(false)
    const real = callTransport(SYSTEM)
    await vi.waitFor(() => expect(warm.signal.aborted).toBe(true))
    await real
    expect(state.chats).toHaveLength(2)
    expect(state.chats[1]!.request.prewarm).toBeUndefined()
  })

  it('never aborts the prewarm while the model is still loading', async () => {
    await writeFile(
      prefixFile(),
      JSON.stringify({
        v: 1,
        modelPath: '/models/model.gguf',
        options: {},
        system: SYSTEM,
        tools: defaultTools,
      }),
    )
    await load()
    await vi.advanceTimersByTimeAsync(6100)
    await vi.waitFor(() => expect(state.chats).toHaveLength(1))
    const warm = state.chats[0]!
    state.clientState = 'STARTING'
    const real = callTransport(SYSTEM)
    await vi.advanceTimersByTimeAsync(500)
    expect(warm.signal.aborted).toBe(false)
    state.clientState = 'BUSY'
    await vi.advanceTimersByTimeAsync(100)
    await vi.waitFor(() => expect(warm.signal.aborted).toBe(true))
    await real
  })
})
