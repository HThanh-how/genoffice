import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => windows },
  app: { whenReady: () => new Promise(() => {}), once: () => undefined },
  powerMonitor: { getSystemIdleTime: () => 0 },
  shell: { openExternal: () => undefined },
}))

const windows: Array<{
  isDestroyed: () => boolean
  webContents: { send: (channel: string, ...args: unknown[]) => void }
}> = []
function fakeWindow(sent: Array<[string, unknown[]]>): void {
  windows.push({
    isDestroyed: () => false,
    webContents: { send: (channel: string, ...args: unknown[]) => sent.push([channel, args]) },
  })
}

interface Catalog {
  models: string[]
  error?: string
}
type ListOptions = { staleOk?: boolean; onRefreshed?: (catalog: Catalog) => void }
const catalogCall = vi.fn(
  async (_cliPath: string | undefined, _options?: ListOptions): Promise<Catalog> => ({
    models: [],
  }),
)
vi.mock('@genoffice/ai-provider/agy-cli', () => ({
  listAgyModels: (cliPath: string | undefined, _deps: unknown, options?: ListOptions) =>
    catalogCall(cliPath, options),
  buildAgyPrompt: () => ({ prompt: '', files: [] }),
  runAgy: async () => ({ text: '' }),
}))

import { AGY_CHAT_CHANNELS } from '@genoffice/ai-provider/agy-chat'
import { AGY_CHAT_MODELS_KEY, registerAgyChat } from '../src/main/fork/agy-chat-ipc'
import { registerAgyOcr } from '../src/main/fork/agy-ocr-ipc'
import { AGY_OCR_CHANNELS, AGY_OCR_SETTINGS_KEY } from '../src/shared/fork/agy-ocr'

/** What `agy models` lists on the installed CLI (2026-12-10). */
const NEW_CATALOG = [
  'gemini-4-neon-high',
  'gemini-4-neon-low',
  'gemini-4-carbon-medium',
  'gemini-4-carbon-high',
  'gemini-4-carbon-low',
  'gemini-4-hydrogen-high',
  'gemini-4-hydrogen-medium',
  'gemini-4-hydrogen-low',
  'gemini-pro-orchestrator',
  'claude-sonnet-5-5-medium',
  'claude-sonnet-5-5-high',
]

const dirs: string[] = []
function paths(initialAi: Record<string, unknown> = {}, initialApp: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'agy-models-migration-'))
  dirs.push(dir)
  const aiSettingsPath = join(dir, 'ai-settings.json')
  const settingsPath = join(dir, 'app-settings.json')
  writeFileSync(aiSettingsPath, JSON.stringify(initialAi), 'utf8')
  writeFileSync(settingsPath, JSON.stringify(initialApp), 'utf8')
  return { dir, aiSettingsPath, settingsPath, cachePath: join(dir, 'usage.json') }
}
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
  catalogCall.mockReset()
  windows.length = 0
})

function wireChat(p: ReturnType<typeof paths>) {
  const handlers = new Map<string, (event: unknown, arg?: unknown) => unknown>()
  registerAgyChat({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    settingsPath: () => p.settingsPath,
    aiSettingsPath: () => p.aiSettingsPath,
    cachePath: () => p.cachePath,
  })
  return (channel: string, ...args: unknown[]) => handlers.get(channel)!(undefined, ...args)
}
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Record<string, any>

describe('agy chat IPC: stored models the CLI retired', () => {
  it('maps the selected model and the enabled list to Gemini 4 once the CLI lists the equivalents', async () => {
    const p = paths(
      { provider: 'agy', providers: { agy: { model: 'gemini-3.8-flash-high' } } },
      {
        [AGY_CHAT_MODELS_KEY]: [
          'gemini-3.8-flash-high',
          'gemini-3.8-flash-low',
          'gemini-3.1-pro-high',
          'claude-sonnet-4-6',
        ],
        unrelated: 'kept',
      },
    )
    catalogCall.mockImplementation(async () => ({ models: NEW_CATALOG }))
    const sent: Array<[string, unknown[]]> = []
    fakeWindow(sent)
    const call = wireChat(p)
    const state = (await call(AGY_CHAT_CHANNELS.state)) as any
    expect(state.selected).toBe('gemini-4-hydrogen-high')
    expect(state.selectedStatus).toBe('verified')
    expect(state.models.map((m: { id: string }) => m.id)).toEqual([
      'gemini-4-hydrogen-high',
      'gemini-4-hydrogen-low',
      'gemini-4-carbon-high',
      'claude-sonnet-5-5-medium',
    ])
    expect(readJson(p.aiSettingsPath).providers.agy.model).toBe('gemini-4-hydrogen-high')
    expect(readJson(p.aiSettingsPath).provider).toBe('agy')
    expect(readJson(p.settingsPath)[AGY_CHAT_MODELS_KEY]).toEqual([
      'gemini-4-hydrogen-high',
      'gemini-4-hydrogen-low',
      'gemini-4-carbon-high',
      'claude-sonnet-5-5-medium',
    ])
    expect(readJson(p.settingsPath).unrelated).toBe('kept')
    // every window re-reads, and a second read changes nothing more
    expect(sent.map(([channel]) => channel)).toEqual([
      AGY_CHAT_CHANNELS.modelChanged,
      'ai:settings-changed',
    ])
    await call(AGY_CHAT_CHANNELS.state)
    expect(sent).toHaveLength(2)
  })

  it('keeps a valid new selection, and an enabled list that is already valid', async () => {
    const p = paths(
      { provider: 'agy', providers: { agy: { model: 'gemini-4-carbon-medium' } } },
      { [AGY_CHAT_MODELS_KEY]: ['gemini-4-carbon-medium', 'gemini-4-hydrogen-low'] },
    )
    const beforeAi = readFileSync(p.aiSettingsPath, 'utf8')
    const beforeApp = readFileSync(p.settingsPath, 'utf8')
    catalogCall.mockImplementation(async () => ({ models: NEW_CATALOG }))
    const sent: Array<[string, unknown[]]> = []
    fakeWindow(sent)
    const state = (await wireChat(p)(AGY_CHAT_CHANNELS.state)) as any
    expect(state.selected).toBe('gemini-4-carbon-medium')
    expect(readFileSync(p.aiSettingsPath, 'utf8')).toBe(beforeAi)
    expect(readFileSync(p.settingsPath, 'utf8')).toBe(beforeApp)
    expect(sent).toEqual([])
  })

  it('writes nothing when the catalog failed, is empty, or has no equivalent (old CLI)', async () => {
    const stored = { provider: 'agy', providers: { agy: { model: 'gemini-3.8-flash-high' } } }
    const enabled = { [AGY_CHAT_MODELS_KEY]: ['gemini-3.8-flash-high', 'claude-sonnet-4-6'] }
    for (const answer of [
      { models: [] as string[], error: 'Timed out waiting for `agy models`' },
      { models: [] as string[] },
      { models: ['gemini-3.8-flash-low', 'gemini-3.8-flash-high', 'claude-sonnet-4-6'] },
      { models: ['gemini-4-neon-high'] }, // Gemini 4 without Hydrogen or Carbon: no equivalent of Flash/Pro
    ]) {
      const p = paths(stored, enabled)
      catalogCall.mockImplementation(async () => answer)
      const sent: Array<[string, unknown[]]> = []
      fakeWindow(sent)
      const state = (await wireChat(p)(AGY_CHAT_CHANNELS.state)) as any
      expect(state.selected).toBe('gemini-3.8-flash-high')
      expect(readJson(p.aiSettingsPath).providers.agy.model).toBe('gemini-3.8-flash-high')
      expect(readJson(p.settingsPath)[AGY_CHAT_MODELS_KEY]).toEqual(enabled[AGY_CHAT_MODELS_KEY])
      expect(sent).toEqual([])
      windows.length = 0
    }
  })

  it('reads the catalog without waiting for a refresh, and hears about the refresh when it lands', async () => {
    const p = paths({ provider: 'agy', providers: { agy: { model: 'gemini-4-hydrogen-high' } } })
    let onRefreshed: ((catalog: Catalog) => void) | undefined
    catalogCall.mockImplementation(async (_cliPath, options) => {
      onRefreshed = options?.onRefreshed
      return { models: ['gemini-4-hydrogen-high'] }
    })
    const sent: Array<[string, unknown[]]> = []
    fakeWindow(sent)
    const call = wireChat(p)
    await call(AGY_CHAT_CHANNELS.state)
    // the main process asks for the stale-while-revalidate behaviour of listAgyModels
    expect(catalogCall.mock.calls[0]![1]?.staleOk).toBe(true)
    expect(onRefreshed).toBeTypeOf('function')
    expect(sent).toEqual([])

    // a refresh that finds the same list says nothing; one that finds a new list tells every window
    onRefreshed!({ models: ['gemini-4-hydrogen-high'] })
    expect(sent).toEqual([])
    onRefreshed!({ models: ['gemini-4-hydrogen-high', 'gemini-4-hydrogen-low'] })
    expect(sent.map(([channel]) => channel)).toEqual([AGY_CHAT_CHANNELS.modelChanged])
    // a failed refresh is ignored
    onRefreshed!({ models: [], error: 'boom' })
    expect(sent).toHaveLength(1)
  })

  it('a refresh that lands later also maps stored retired ids', async () => {
    const p = paths({ provider: 'agy', providers: { agy: { model: 'gemini-3.8-flash-low' } } })
    let onRefreshed: ((catalog: Catalog) => void) | undefined
    catalogCall.mockImplementation(async (_cliPath, options) => {
      onRefreshed = options?.onRefreshed
      return { models: ['gemini-3.8-flash-low'] } // the stale answer: the CLI used to list it
    })
    const sent: Array<[string, unknown[]]> = []
    fakeWindow(sent)
    const call = wireChat(p)
    expect(((await call(AGY_CHAT_CHANNELS.state)) as any).selected).toBe('gemini-3.8-flash-low')
    onRefreshed!({ models: NEW_CATALOG })
    expect(readJson(p.aiSettingsPath).providers.agy.model).toBe('gemini-4-hydrogen-low')
    expect(sent.map(([channel]) => channel)).toEqual([
      AGY_CHAT_CHANNELS.modelChanged,
      'ai:settings-changed',
    ])
    // the next read shows the migrated choice
    expect(((await call(AGY_CHAT_CHANNELS.state)) as any).selected).toBe('gemini-4-hydrogen-low')
  })
})

describe('agy OCR IPC: stored OCR model the CLI retired', () => {
  function wireOcr(p: ReturnType<typeof paths>) {
    const handlers = new Map<string, (event: unknown, arg?: unknown) => unknown>()
    registerAgyOcr({
      ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
      settingsPath: () => p.settingsPath,
      userDataPath: () => p.dir,
      getDocumentMemory: () => null,
    })
    return (channel: string, ...args: unknown[]) => handlers.get(channel)!(undefined, ...args)
  }

  it('opening the model list stores Hydrogen Low in place of the old default', async () => {
    const p = paths(
      {},
      { [AGY_OCR_SETTINGS_KEY]: { enabled: true, model: 'gemini-3.8-flash-low' } },
    )
    catalogCall.mockImplementation(async () => ({ models: NEW_CATALOG }))
    const call = wireOcr(p)
    const list = (await call(AGY_OCR_CHANNELS.listModels)) as any
    expect(list.models[0]).toEqual({ id: 'gemini-4-hydrogen-low', cheapest: true })
    const saved = readJson(p.settingsPath)[AGY_OCR_SETTINGS_KEY]
    expect(saved.model).toBe('gemini-4-hydrogen-low')
    expect(saved.enabled).toBe(true)
  })

  it('keeps a chosen model the CLI lists, and does nothing when the catalog failed', async () => {
    const p = paths({}, { [AGY_OCR_SETTINGS_KEY]: { enabled: true, model: 'gemini-4-carbon-low' } })
    catalogCall.mockImplementation(async () => ({ models: NEW_CATALOG }))
    await wireOcr(p)(AGY_OCR_CHANNELS.listModels)
    expect(readJson(p.settingsPath)[AGY_OCR_SETTINGS_KEY].model).toBe('gemini-4-carbon-low')

    const q = paths(
      {},
      { [AGY_OCR_SETTINGS_KEY]: { enabled: true, model: 'gemini-3.8-flash-low' } },
    )
    catalogCall.mockImplementation(async () => ({ models: [], error: 'agy not found' }))
    const list = (await wireOcr(q)(AGY_OCR_CHANNELS.listModels)) as any
    expect(list.error).toBe('agy not found')
    expect(readJson(q.settingsPath)[AGY_OCR_SETTINGS_KEY].model).toBe('gemini-3.8-flash-low')
  })
})
