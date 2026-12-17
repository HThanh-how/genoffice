import { afterEach, describe, expect, it, vi } from 'vitest'
import { CLI, FakeChild, fsDeps, runDeps, tick } from './helpers/agy-fake'
import {
  AGY_ROLE_TARGET,
  agyPreferredModel,
  isRetiredAgyModelId,
  migrateAgyModelId,
  migrateAgyModelList,
  parseAgyModelId,
  pickAgyModel,
} from '../src/agy-models'
import { AGY_CHAT_DEFAULT_MODEL, agyChatModelInfo, firstRunChatModel } from '../src/agy-chat'
import { AGY_DEFAULT_MODEL } from '../src/agy-meta'
import { AGY_OCR_DEFAULT_MODEL, rankAgyOcrModels } from '../src/agy-ocr'
import { agyModelHasBakedEffort, resolveAgyEffort } from '../src/agy-effort'
import { clearAgyChatDefaults } from '../src/agy-default'
import {
  chatModelFor,
  clearAgyModelsCache,
  knownAgyModels,
  listAgyModels,
  remapRetiredAgyModel,
  runAgy,
} from '../src/agy-cli'

/** `agy models` as the installed CLI answered on 2026-12-10 (ids only; the CLI adds a label per line). */
const REAL_CATALOG = [
  'gemini-4-neon-high',
  'gemini-4-neon-xhigh',
  'gemini-4-neon-medium',
  'gemini-4-neon-low',
  'gemini-4-carbon-medium',
  'gemini-4-carbon-high',
  'gemini-4-carbon-low',
  'gemini-4-hydrogen-high',
  'gemini-4-hydrogen-xhigh',
  'gemini-4-hydrogen-medium',
  'gemini-4-hydrogen-low',
  'gemini-pro-orchestrator-neon',
  'gemini-pro-orchestrator',
  'gemini-pro-orchestrator-argon',
  'claude-opus-5-5-low',
  'claude-opus-5-5-medium',
  'claude-opus-5-5-high',
  'claude-sonnet-5-5-low',
  'claude-sonnet-5-5-medium',
  'claude-sonnet-5-5-high',
]
const without = (...ids: string[]) => REAL_CATALOG.filter((id) => !ids.includes(id))
const HYDROGEN = REAL_CATALOG.filter((id) => id.includes('hydrogen'))

describe('parseAgyModelId', () => {
  it('reads the line and effort of the current ids', () => {
    expect(parseAgyModelId('gemini-4-hydrogen-high')).toEqual({
      id: 'gemini-4-hydrogen-high',
      family: 'gemini',
      line: 'hydrogen',
      effort: 'high',
      retired: false,
    })
    expect(parseAgyModelId('gemini-4-neon-xhigh')).toMatchObject({ line: 'neon', effort: 'xhigh' })
    expect(parseAgyModelId('claude-sonnet-5-5-medium')).toMatchObject({
      family: 'claude',
      claudeName: 'sonnet',
      effort: 'medium',
      retired: false,
    })
  })

  it('does not take the orchestrator variant for an effort', () => {
    for (const id of [
      'gemini-pro-orchestrator',
      'gemini-pro-orchestrator-neon',
      'gemini-pro-orchestrator-argon',
    ]) {
      const parsed = parseAgyModelId(id)
      expect(parsed).toMatchObject({ family: 'gemini', line: 'orchestrator', retired: false })
      expect(parsed.effort).toBeUndefined()
    }
  })

  it('flags only retired generations', () => {
    for (const id of [
      'gemini-3.8-flash-high',
      'gemini-3.1-pro-low',
      'gemini-3-flash-medium',
      'gemini-flash-high',
      'claude-sonnet-4-6',
      'claude-opus-4-7',
      'claude-sonnet-4-6-high',
    ])
      expect(isRetiredAgyModelId(id), id).toBe(true)
    for (const id of REAL_CATALOG) expect(isRetiredAgyModelId(id), id).toBe(false)
    expect(isRetiredAgyModelId('gpt-oss-120b-medium')).toBe(false)
    expect(isRetiredAgyModelId('something-custom')).toBe(false)
    expect(isRetiredAgyModelId('')).toBe(false)
  })
})

describe('preferred ids', () => {
  it('chat asks for Hydrogen High, OCR and background work for Hydrogen Low', () => {
    expect(AGY_CHAT_DEFAULT_MODEL).toBe('gemini-4-hydrogen-high')
    expect(AGY_DEFAULT_MODEL).toBe('gemini-4-hydrogen-low')
    expect(AGY_OCR_DEFAULT_MODEL).toBe('gemini-4-hydrogen-low')
    expect(agyPreferredModel('chat')).toBe('gemini-4-hydrogen-high')
    expect(AGY_ROLE_TARGET.ocr).toEqual({ line: 'hydrogen', effort: 'low' })
  })
})

describe('pickAgyModel: a model is always chosen from the CLI list', () => {
  it('full catalog: the preferred id of each role', () => {
    expect(pickAgyModel('chat', REAL_CATALOG)).toEqual({
      model: 'gemini-4-hydrogen-high',
      source: 'preferred',
    })
    expect(pickAgyModel('ocr', REAL_CATALOG)).toEqual({
      model: 'gemini-4-hydrogen-low',
      source: 'preferred',
    })
    expect(pickAgyModel('background', REAL_CATALOG)?.model).toBe('gemini-4-hydrogen-low')
  })

  it('Hydrogen without High: the nearest effort of the same line (Medium, then XHigh, then Low)', () => {
    expect(pickAgyModel('chat', without('gemini-4-hydrogen-high'))).toEqual({
      model: 'gemini-4-hydrogen-medium',
      source: 'same-line',
    })
    expect(
      pickAgyModel('chat', without('gemini-4-hydrogen-high', 'gemini-4-hydrogen-medium')),
    ).toEqual({
      model: 'gemini-4-hydrogen-xhigh',
      source: 'same-line',
    })
    expect(pickAgyModel('chat', ['gemini-4-hydrogen-low'])?.model).toBe('gemini-4-hydrogen-low')
    // background work goes the other way: Low, then Medium, then High
    expect(pickAgyModel('ocr', without('gemini-4-hydrogen-low'))?.model).toBe(
      'gemini-4-hydrogen-medium',
    )
    expect(pickAgyModel('ocr', ['gemini-4-hydrogen-high', 'gemini-4-hydrogen-xhigh'])?.model).toBe(
      'gemini-4-hydrogen-high',
    )
  })

  it('no Hydrogen at all: the next lightest line (Carbon, then Neon), nearest effort', () => {
    const noHydrogen = REAL_CATALOG.filter((id) => !id.includes('hydrogen'))
    expect(pickAgyModel('chat', noHydrogen)).toEqual({
      model: 'gemini-4-carbon-high',
      source: 'other-line',
    })
    expect(pickAgyModel('ocr', noHydrogen)).toEqual({
      model: 'gemini-4-carbon-low',
      source: 'other-line',
    })
    const neonOnly = noHydrogen.filter((id) => !id.includes('carbon'))
    expect(pickAgyModel('chat', neonOnly)?.model).toBe('gemini-4-neon-high')
    expect(pickAgyModel('ocr', neonOnly)?.model).toBe('gemini-4-neon-low')
  })

  it('an old CLI without Gemini 4 keeps the last 3.x default, else the first Gemini listed', () => {
    const old = ['gemini-3.8-flash-low', 'gemini-3.8-flash-high', 'claude-sonnet-4-6']
    expect(pickAgyModel('chat', old)).toEqual({
      model: 'gemini-3.8-flash-high',
      source: 'legacy-default',
    })
    expect(pickAgyModel('ocr', old)).toEqual({
      model: 'gemini-3.8-flash-low',
      source: 'legacy-default',
    })
    expect(pickAgyModel('chat', ['claude-sonnet-4-6', 'gemini-3.1-pro-low'])).toEqual({
      model: 'gemini-3.1-pro-low',
      source: 'first-listed',
    })
  })

  it('orchestrators are the last resort among Gemini models; Claude and GPT are never picked', () => {
    expect(
      pickAgyModel('chat', ['claude-opus-5-5-low', 'gemini-pro-orchestrator', 'gemini-x-1']),
    ).toEqual({ model: 'gemini-x-1', source: 'first-listed' })
    expect(pickAgyModel('chat', ['claude-opus-5-5-low', 'gemini-pro-orchestrator-argon'])).toEqual({
      model: 'gemini-pro-orchestrator-argon',
      source: 'first-listed',
    })
    expect(pickAgyModel('chat', ['claude-sonnet-5-5-high', 'gpt-oss-120b-medium'])).toBeUndefined()
  })

  it('an empty, missing or malformed list picks nothing (it never invents an id)', () => {
    expect(pickAgyModel('chat', [])).toBeUndefined()
    expect(pickAgyModel('chat', undefined)).toBeUndefined()
    expect(pickAgyModel('ocr', ['', '  '])).toBeUndefined()
    expect(pickAgyModel('ocr', 'gemini-4-hydrogen-low' as unknown as string[])).toBeUndefined()
  })

  it('whatever it returns is in the list', () => {
    for (const id of REAL_CATALOG) {
      const list = REAL_CATALOG.filter((x) => x !== id)
      for (const role of ['chat', 'ocr', 'background'] as const)
        expect(list).toContain(pickAgyModel(role, list)!.model)
    }
  })

  it('the first-run chat model follows the same order and answers nothing for a failed catalog', () => {
    expect(firstRunChatModel({ models: REAL_CATALOG })).toBe('gemini-4-hydrogen-high')
    expect(firstRunChatModel({ models: HYDROGEN.filter((id) => id.endsWith('low')) })).toBe(
      'gemini-4-hydrogen-low',
    )
    expect(firstRunChatModel({ models: REAL_CATALOG, error: 'timeout' })).toBeUndefined()
    expect(firstRunChatModel({ models: [] })).toBeUndefined()
  })
})

describe('migrating ids the CLI retired', () => {
  it('maps Flash to Hydrogen and Pro to Carbon at the same effort', () => {
    expect(migrateAgyModelId('gemini-3.8-flash-high', REAL_CATALOG)).toBe('gemini-4-hydrogen-high')
    expect(migrateAgyModelId('gemini-3.8-flash-low', REAL_CATALOG)).toBe('gemini-4-hydrogen-low')
    expect(migrateAgyModelId('gemini-3.7-flash-medium', REAL_CATALOG)).toBe(
      'gemini-4-hydrogen-medium',
    )
    expect(migrateAgyModelId('gemini-flash-high', REAL_CATALOG)).toBe('gemini-4-hydrogen-high')
    expect(migrateAgyModelId('gemini-3.1-pro-high', REAL_CATALOG)).toBe('gemini-4-carbon-high')
    expect(migrateAgyModelId('gemini-3.1-pro-low', REAL_CATALOG)).toBe('gemini-4-carbon-low')
  })

  it('takes the nearest effort when the target line lacks it', () => {
    expect(migrateAgyModelId('gemini-3.1-pro-xhigh', REAL_CATALOG)).toBe('gemini-4-carbon-high')
    expect(migrateAgyModelId('gemini-3.8-flash-high', without('gemini-4-hydrogen-high'))).toBe(
      'gemini-4-hydrogen-medium',
    )
  })

  it('maps Claude 4.x to the same name at 5.5; no effort means Medium', () => {
    expect(migrateAgyModelId('claude-sonnet-4-6', REAL_CATALOG)).toBe('claude-sonnet-5-5-medium')
    expect(migrateAgyModelId('claude-sonnet-4-6-high', REAL_CATALOG)).toBe('claude-sonnet-5-5-high')
    expect(migrateAgyModelId('claude-opus-4-7', REAL_CATALOG)).toBe('claude-opus-5-5-medium')
  })

  it('never rewrites a valid choice', () => {
    for (const id of REAL_CATALOG) expect(migrateAgyModelId(id, REAL_CATALOG), id).toBeUndefined()
    // an id the CLI still lists stays even if it belongs to a retired generation
    expect(
      migrateAgyModelId('gemini-3.8-flash-high', ['gemini-3.8-flash-high', ...REAL_CATALOG]),
    ).toBe(undefined)
    expect(migrateAgyModelId('my-custom-model', REAL_CATALOG)).toBeUndefined()
    expect(migrateAgyModelId('gpt-oss-120b-medium', REAL_CATALOG)).toBeUndefined()
    expect(migrateAgyModelId('', REAL_CATALOG)).toBeUndefined()
  })

  it('does nothing when the CLI offers no equivalent (old CLI, empty or unknown list)', () => {
    expect(migrateAgyModelId('gemini-3.8-flash-high', ['gemini-3.8-flash-low'])).toBeUndefined()
    expect(migrateAgyModelId('gemini-3.8-flash-high', [])).toBeUndefined()
    expect(migrateAgyModelId('gemini-3.8-flash-high', undefined)).toBeUndefined()
    expect(migrateAgyModelId('claude-sonnet-4-6', HYDROGEN)).toBeUndefined()
  })

  it('migrates an enabled list, keeps valid entries and does not duplicate', () => {
    const out = migrateAgyModelList(
      [
        'gemini-3.8-flash-high',
        'gemini-3.8-flash-low',
        'gemini-4-hydrogen-high',
        'claude-sonnet-4-6',
        'my-custom-model',
      ],
      REAL_CATALOG,
    )
    expect(out.models).toEqual([
      'gemini-4-hydrogen-high',
      'gemini-4-hydrogen-low',
      'claude-sonnet-5-5-medium',
      'my-custom-model',
    ])
    expect(out.changed).toBe(true)
    expect(out.moves).toEqual([
      { from: 'gemini-3.8-flash-high', to: 'gemini-4-hydrogen-high' },
      { from: 'gemini-3.8-flash-low', to: 'gemini-4-hydrogen-low' },
      { from: 'claude-sonnet-4-6', to: 'claude-sonnet-5-5-medium' },
    ])
    const same = migrateAgyModelList(
      ['gemini-4-hydrogen-high', 'claude-opus-5-5-low'],
      REAL_CATALOG,
    )
    expect(same.changed).toBe(false)
    expect(same.models).toEqual(['gemini-4-hydrogen-high', 'claude-opus-5-5-low'])
  })
})

describe('quota cost table', () => {
  it('Gemini 4 and Claude 5.5 rows exist and are flagged as not measured', () => {
    for (const id of REAL_CATALOG) {
      const info = agyChatModelInfo(id)
      expect(info.relativeCost, id).toBeGreaterThan(0)
      expect(info.costMeasured, id).toBe(false)
    }
    expect(agyChatModelInfo('gemini-4-hydrogen-low').relativeCost).toBe(1)
    expect(agyChatModelInfo('gemini-4-hydrogen-high').relativeCost).toBe(3.4)
    // heavier lines and higher efforts never look cheaper than the lighter ones
    const cost = (id: string) => agyChatModelInfo(id).relativeCost
    expect(cost('gemini-4-hydrogen-high')).toBeGreaterThan(cost('gemini-4-hydrogen-medium'))
    expect(cost('gemini-4-hydrogen-xhigh')).toBeGreaterThan(cost('gemini-4-hydrogen-high'))
    expect(cost('gemini-4-carbon-low')).toBeGreaterThan(cost('gemini-4-hydrogen-low'))
    expect(cost('gemini-4-neon-low')).toBeGreaterThan(cost('gemini-4-carbon-low'))
    expect(cost('claude-opus-5-5-low')).toBeGreaterThanOrEqual(cost('claude-sonnet-5-5-low'))
  })

  it('the rows measured on the retired models stay marked as measured', () => {
    expect(agyChatModelInfo('gemini-3.8-flash-high')).toMatchObject({
      relativeCost: 3.4,
      costMeasured: true,
    })
    expect(agyChatModelInfo('claude-sonnet-4-6')).toMatchObject({
      relativeCost: 10,
      costMeasured: true,
    })
  })

  it('weight class and speed follow the line, not Google naming', () => {
    expect(agyChatModelInfo('gemini-4-hydrogen-low')).toMatchObject({
      tier: 'flash',
      speed: 'fast',
    })
    expect(agyChatModelInfo('gemini-4-hydrogen-high')).toMatchObject({
      tier: 'flash',
      speed: 'slow',
    })
    expect(agyChatModelInfo('gemini-4-carbon-medium')).toMatchObject({
      tier: 'pro',
      speed: 'balanced',
    })
    expect(agyChatModelInfo('gemini-pro-orchestrator-neon').tier).toBe('pro')
    expect(agyChatModelInfo('gemini-4-hydrogen-high').group).toBe('Gemini Models')
    expect(agyChatModelInfo('claude-sonnet-5-5-high').group).toBe('Claude and GPT models')
  })
})

describe('effort suffix of the current ids', () => {
  it('every id that ends in an effort carries it, so --effort is not sent', () => {
    for (const id of REAL_CATALOG.filter((x) => !x.includes('orchestrator'))) {
      expect(agyModelHasBakedEffort(id), id).toBe(true)
      expect(resolveAgyEffort({ task: 'chat', model: id })).toBeUndefined()
      expect(resolveAgyEffort({ task: 'ocr', effort: 'high', model: id })).toBeUndefined()
    }
  })

  it('orchestrator ids have no effort of their own, so the task default applies', () => {
    for (const id of [
      'gemini-pro-orchestrator',
      'gemini-pro-orchestrator-neon',
      'gemini-pro-orchestrator-argon',
    ]) {
      expect(agyModelHasBakedEffort(id), id).toBe(false)
      expect(resolveAgyEffort({ task: 'chat', model: id }), id).toBe('medium')
      expect(agyChatModelInfo(id).effort, id).toBeUndefined()
    }
  })
})

describe('OCR model ranking with the current catalog', () => {
  it('puts Hydrogen Low first, then the other light efforts, then the rest', () => {
    const ranked = rankAgyOcrModels(REAL_CATALOG)
    expect(ranked[0]).toEqual({ id: 'gemini-4-hydrogen-low', cheapest: true })
    expect(ranked[1]!.id).toBe('gemini-4-hydrogen-medium')
    expect(ranked[2]!.id).toBe('gemini-4-hydrogen-high')
    expect(ranked.filter((m) => m.cheapest).map((m) => m.id)).toEqual(['gemini-4-hydrogen-low'])
    expect(ranked).toHaveLength(REAL_CATALOG.length)
  })
})

// ---------------------------------------------------------------------------------------------
// the CLI side: the last catalog read decides what is sent
// ---------------------------------------------------------------------------------------------

const catalogText = (ids: readonly string[]) => ids.map((id) => `${id}\tLabel`).join('\n') + '\n'
const readCatalog = async (ids: readonly string[], cliPath: string | undefined = CLI) => {
  const run = vi.fn(async () => catalogText(ids))
  const deps = { ...fsDeps('win32', { [CLI]: { exec: false } }), run, now: () => 0 }
  const result = await listAgyModels(cliPath, deps, { force: true })
  return { result, run }
}

afterEach(() => {
  clearAgyModelsCache()
  clearAgyChatDefaults()
})

describe('remapRetiredAgyModel and chatModelFor', () => {
  it('sends a stored retired id as its Gemini 4 equivalent once the catalog was read', async () => {
    clearAgyModelsCache()
    // nothing read yet: the stored id goes as it is
    expect(remapRetiredAgyModel('gemini-3.8-flash-high', CLI)).toBe('gemini-3.8-flash-high')
    await readCatalog(REAL_CATALOG)
    expect(knownAgyModels(CLI)).toEqual(REAL_CATALOG)
    expect(remapRetiredAgyModel('gemini-3.8-flash-high', CLI)).toBe('gemini-4-hydrogen-high')
    expect(chatModelFor({ apiKey: '', model: 'gemini-3.1-pro-high', cliPath: CLI })).toBe(
      'gemini-4-carbon-high',
    )
    expect(chatModelFor({ apiKey: '', model: 'claude-sonnet-4-6', cliPath: CLI })).toBe(
      'claude-sonnet-5-5-medium',
    )
  })

  it('leaves a valid or unknown stored id alone, and another CLI path is not affected', async () => {
    await readCatalog(REAL_CATALOG)
    expect(chatModelFor({ apiKey: '', model: 'gemini-4-neon-low', cliPath: CLI })).toBe(
      'gemini-4-neon-low',
    )
    expect(chatModelFor({ apiKey: '', model: 'my-custom-model', cliPath: CLI })).toBe(
      'my-custom-model',
    )
    // the catalog of CLI was read; an auto-detect ('' path) config has no catalog of its own yet
    expect(remapRetiredAgyModel('gemini-3.8-flash-high', undefined)).toBe('gemini-3.8-flash-high')
  })

  it('an old CLI that still lists the 3.x ids keeps them', async () => {
    await readCatalog(['gemini-3.8-flash-high', 'gemini-3.8-flash-low'])
    expect(remapRetiredAgyModel('gemini-3.8-flash-high', CLI)).toBe('gemini-3.8-flash-high')
  })

  it('a first run with no stored model uses the catalog pick, or fails plainly when there is none', async () => {
    await readCatalog(without('gemini-4-hydrogen-high'))
    expect(chatModelFor({ apiKey: '', model: '', cliPath: CLI })).toBe('gemini-4-hydrogen-medium')
    await readCatalog(['claude-sonnet-5-5-high'])
    expect(() => chatModelFor({ apiKey: '', model: '', cliPath: CLI })).toThrow(
      /does not offer a chat model/,
    )
  })
})

describe('runAgy sends a model the CLI has', () => {
  const argsOf = async (model: string, task: 'ocr' | 'media' | 'chat' = 'ocr') => {
    const child = new FakeChild()
    const { deps, spawned } = runDeps(child)
    const promise = runAgy({ cliPath: CLI, model, prompt: 'x', task }, deps)
    await tick()
    child.emitLines([
      '{"event":"result","result":{"conversation_id":"c1","status":"SUCCESS","response":"ok"}}',
    ])
    child.exit(0)
    await promise
    const args = spawned[0]!.args
    return args[args.indexOf('--model') + 1]
  }

  it('maps a stored retired OCR model (the old default) to Hydrogen Low', async () => {
    await readCatalog(REAL_CATALOG)
    expect(await argsOf('gemini-3.8-flash-low')).toBe('gemini-4-hydrogen-low')
  })

  it('replaces the app default that this CLI does not list by the nearest listed model', async () => {
    await readCatalog(without('gemini-4-hydrogen-low'))
    expect(await argsOf(AGY_OCR_DEFAULT_MODEL)).toBe('gemini-4-hydrogen-medium')
    expect(await argsOf(AGY_DEFAULT_MODEL, 'media')).toBe('gemini-4-hydrogen-medium')
  })

  it('a model the person picked that is not a default is sent untouched, even if unlisted', async () => {
    await readCatalog(REAL_CATALOG)
    expect(await argsOf('gemini-4-argon-low')).toBe('gemini-4-argon-low')
  })

  it('with no catalog read yet the id goes as given (nothing is waited for)', async () => {
    clearAgyModelsCache()
    expect(await argsOf('gemini-3.8-flash-low')).toBe('gemini-3.8-flash-low')
    expect(await argsOf(AGY_OCR_DEFAULT_MODEL)).toBe('gemini-4-hydrogen-low')
  })

  it('the CLI lists no Gemini at all: a plain error instead of an id it cannot serve', async () => {
    await readCatalog(['claude-sonnet-5-5-high'])
    const { deps, spawned } = runDeps(new FakeChild())
    await expect(
      runAgy({ cliPath: CLI, model: AGY_OCR_DEFAULT_MODEL, prompt: 'x', task: 'ocr' }, deps),
    ).rejects.toThrow(/lists no Gemini model/)
    expect(spawned).toHaveLength(0)
  })
})

describe('listAgyModels: stale answer at once, one refresh behind it', () => {
  const makeDeps = (ids: () => readonly string[], clock: { now: number }) => {
    const run = vi.fn(async () => catalogText(ids()))
    return {
      deps: { ...fsDeps('win32', { [CLI]: { exec: false } }), run, now: () => clock.now },
      run,
    }
  }

  it('an expired cache is served immediately and refreshed once, however many callers ask', async () => {
    clearAgyModelsCache()
    const clock = { now: 1_000 }
    let list: readonly string[] = ['gemini-4-hydrogen-low']
    const { deps, run } = makeDeps(() => list, clock)
    expect((await listAgyModels(CLI, deps)).models).toEqual(['gemini-4-hydrogen-low'])
    expect(run).toHaveBeenCalledTimes(1)

    clock.now += 10 * 60_000 // past the 3 minute cache
    list = ['gemini-4-hydrogen-low', 'gemini-4-hydrogen-high']
    const refreshed: string[][] = []
    // the read is held open so the test can see that callers do not wait for it
    let release: (text: string) => void = () => undefined
    run.mockImplementationOnce(() => new Promise<string>((resolve) => (release = resolve)))
    const [a, b, c] = await Promise.all([
      listAgyModels(CLI, deps, { staleOk: true, onRefreshed: (r) => refreshed.push(r.models) }),
      listAgyModels(CLI, deps, { staleOk: true }),
      listAgyModels(CLI, deps, { staleOk: true }),
    ])
    for (const answer of [a, b, c]) expect(answer.models).toEqual(['gemini-4-hydrogen-low'])
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2)) // one refresh for all three
    await tick()
    expect(run).toHaveBeenCalledTimes(2)
    expect(refreshed).toEqual([])

    release(catalogText(list))
    await vi.waitFor(() => expect(refreshed).toEqual([list]))
    expect(knownAgyModels(CLI)).toEqual(list)
    // fresh again: no further read
    await listAgyModels(CLI, deps, { staleOk: true })
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('the very first read has nothing to serve and waits for the CLI', async () => {
    clearAgyModelsCache()
    const clock = { now: 0 }
    const { deps, run } = makeDeps(() => ['gemini-4-hydrogen-high'], clock)
    expect((await listAgyModels(CLI, deps, { staleOk: true })).models).toEqual([
      'gemini-4-hydrogen-high',
    ])
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('a failing background refresh keeps serving the last list and never throws', async () => {
    clearAgyModelsCache()
    const clock = { now: 0 }
    const { deps, run } = makeDeps(() => ['gemini-4-hydrogen-high'], clock)
    await listAgyModels(CLI, deps)
    clock.now += 10 * 60_000
    run.mockRejectedValueOnce(new Error('agy exploded'))
    const served = await listAgyModels(CLI, deps, { staleOk: true })
    expect(served.models).toEqual(['gemini-4-hydrogen-high'])
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2))
    expect(knownAgyModels(CLI)).toEqual(['gemini-4-hydrogen-high'])
  })

  it('reports a clear error when the CLI cannot run at all', async () => {
    clearAgyModelsCache()
    const run = vi.fn(async () => {
      throw new Error('spawn ENOENT')
    })
    const deps = { ...fsDeps('win32', { [CLI]: { exec: false } }), run, now: () => 0 }
    const result = await listAgyModels(CLI, deps, { staleOk: true })
    expect(result.models).toEqual([])
    expect(result.error).toMatch(/ENOENT/)
    expect(pickAgyModel('chat', result.models)).toBeUndefined()
  })
})
