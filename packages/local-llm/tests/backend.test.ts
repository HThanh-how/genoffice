import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Llama } from 'node-llama-cpp'
import {
  clearGpuGuard,
  currentBackend,
  gpuRunInterrupted,
  releaseOwnGuard,
  isNoBinaryFound,
  openLlama,
  type OpenOptions,
} from '../src/host/backend'
import { createOutgoing } from '../src/host/outgoing'
import { DEFAULT_LOCAL_OPTIONS } from '../src/protocol'

class NoBinaryFoundError extends Error {
  constructor() {
    super('no binary')
    this.name = 'NoBinaryFoundError'
  }
}
const llama = (gpu: unknown) => ({ gpu }) as unknown as Llama

describe('openLlama', () => {
  it('uses the backend that was asked for when it exists', async () => {
    const getLlama = vi.fn(async (o: { gpu?: unknown }) => llama(o.gpu))
    const result = await openLlama(getLlama, false, { build: 'never' })
    expect(result.backendFallback).toBe(false)
    expect(getLlama).toHaveBeenCalledTimes(1)
    expect(getLlama.mock.calls[0]![0]).toMatchObject({ gpu: false, build: 'never' })
  })

  it('falls back to the available backend when no CPU build exists (Apple Silicon ships Metal only)', async () => {
    const getLlama = vi.fn(async (o: { gpu?: unknown }) => {
      if (o.gpu === false) throw new NoBinaryFoundError()
      return llama(o.gpu)
    })
    const result = await openLlama(getLlama, false, { build: 'never', skipDownload: true })
    expect(result.backendFallback).toBe(true)
    expect(getLlama.mock.calls.map(([o]) => o.gpu)).toEqual([false, 'auto'])
    expect(getLlama.mock.calls[1]![0]).toMatchObject({ build: 'never', skipDownload: true })
  })

  it('does not hide a missing binary the person asked for explicitly, or any other failure', async () => {
    const missing = vi.fn(async () => {
      throw new NoBinaryFoundError()
    })
    // an explicit GPU request that cannot start is retried once on the CPU (see the GPU suite below);
    // when that is missing too the failure is reported, not swallowed
    await expect(
      openLlama(missing, 'vulkan', {}, { availableBytes: () => 8 * 1024 ** 3, guardDir: tmpdir() }),
    ).rejects.toThrow('no binary')
    expect(missing).toHaveBeenCalledTimes(2)
    const broken = vi.fn(async () => {
      throw new Error('dlopen failed')
    })
    await expect(openLlama(broken, false, {})).rejects.toThrow('dlopen failed')
    expect(broken).toHaveBeenCalledTimes(1)
  })

  it('recognises the error by name', () => {
    expect(isNoBinaryFound(new NoBinaryFoundError())).toBe(true)
    expect(isNoBinaryFound(new Error('x'))).toBe(false)
    expect(isNoBinaryFound('NoBinaryFoundError')).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------------
// GPU backends: "auto" / "vulkan" must always end in a working backend and say which one it is.
// ---------------------------------------------------------------------------------------------
describe('openLlama with a GPU request', () => {
  const GiB = 1024 ** 3
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'gen-gpu-guard-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })
  const vulkan = () =>
    ({
      gpu: 'vulkan',
      getGpuDeviceNames: async () => ['AMD Radeon 780M Graphics'],
      dispose: vi.fn(async () => {}),
    }) as unknown as Llama
  const cpu = () => ({ gpu: false, dispose: vi.fn(async () => {}) }) as unknown as Llama
  const options = (extra: Partial<OpenOptions> = {}): OpenOptions => ({
    guardDir: dir,
    availableBytes: () => 8 * GiB,
    ...extra,
  })
  const guard = () => join(dir, 'genoffice-local-llm-gpu.guard')

  it('opens Vulkan for "auto" and reports the device, leaving the crash guard in place', async () => {
    const getLlama = vi.fn(async (o: { gpu?: unknown }) => (o.gpu === false ? cpu() : vulkan()))
    const { backend, backendFallback } = await openLlama(
      getLlama,
      'auto',
      { build: 'never' },
      options(),
    )
    expect(backend).toEqual({
      kind: 'vulkan',
      device: 'AMD Radeon 780M Graphics',
      requested: 'auto',
      fellBack: false,
    })
    expect(backendFallback).toBe(false)
    expect(getLlama).toHaveBeenCalledTimes(1)
    expect(currentBackend()).toEqual(backend)
    // removed only once a whole chat has completed on it
    expect(existsSync(guard())).toBe(true)
  })

  it('falls back to the CPU when the GPU backend fails to open, without a guard left behind', async () => {
    const getLlama = vi.fn(async (o: { gpu?: unknown }) => {
      if (o.gpu !== false) throw new Error('vkCreateInstance failed')
      return cpu()
    })
    const { backend } = await openLlama(getLlama, 'auto', {}, options())
    expect(getLlama.mock.calls.map(([o]) => o.gpu)).toEqual(['auto', false])
    expect(backend).toEqual({
      kind: 'cpu',
      requested: 'auto',
      fellBack: true,
      reason: 'init-failed',
    })
    expect(existsSync(guard())).toBe(false)
  })

  it('treats the NoBinaryFoundError of a driver that cannot load the same way, also for "vulkan"', async () => {
    const getLlama = vi.fn(async (o: { gpu?: unknown }) => {
      if (o.gpu === 'vulkan') throw new NoBinaryFoundError()
      return cpu()
    })
    const { backend } = await openLlama(getLlama, 'vulkan', {}, options())
    expect(backend).toMatchObject({
      kind: 'cpu',
      requested: 'vulkan',
      fellBack: true,
      reason: 'init-failed',
    })
  })

  it('gives up on a GPU backend that does not answer and disposes it if it finally arrives', async () => {
    let arrive!: (llama: Llama) => void
    const late = vulkan()
    const getLlama = vi.fn(async (o: { gpu?: unknown }) =>
      o.gpu === false ? cpu() : new Promise<Llama>((resolve) => (arrive = resolve)),
    )
    const { backend } = await openLlama(getLlama, 'vulkan', {}, options({ gpuTimeoutMs: 20 }))
    expect(backend).toMatchObject({ kind: 'cpu', fellBack: true, reason: 'init-timeout' })
    expect(late.dispose).not.toHaveBeenCalled()
    arrive(late)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(late.dispose).toHaveBeenCalledOnce()
    expect(existsSync(guard())).toBe(false)
  })

  it('stays on the CPU when there is not enough free memory for the GPU path', async () => {
    const getLlama = vi.fn(async (_options: { gpu?: unknown }) => cpu())
    const { backend } = await openLlama(
      getLlama,
      'auto',
      {},
      options({ availableBytes: () => 3 * GiB }),
    )
    expect(getLlama).toHaveBeenCalledTimes(1)
    expect(getLlama.mock.calls[0]![0]).toMatchObject({ gpu: false })
    expect(backend).toMatchObject({ kind: 'cpu', fellBack: true, reason: 'low-memory' })
    expect(existsSync(guard())).toBe(false)
  })

  it('is not a fallback when "auto" finds no GPU and node-llama-cpp itself picks the CPU', async () => {
    const getLlama = vi.fn(async () => cpu())
    const { backend } = await openLlama(getLlama, 'auto', {}, options())
    expect(backend).toEqual({ kind: 'cpu', requested: 'auto', fellBack: false })
    expect(existsSync(guard())).toBe(false)
  })

  it('keeps "auto" on the CPU after a GPU run died, until "vulkan" is chosen again or the note expires', async () => {
    const dead = 2 ** 22 + 12345 // not a live process id
    const note = (at: number) =>
      writeFileSync(guard(), JSON.stringify({ pid: dead, at, requested: 'auto' }))
    note(Date.now())
    const getLlama = vi.fn(async (o: { gpu?: unknown }) => (o.gpu === false ? cpu() : vulkan()))
    const first = await openLlama(getLlama, 'auto', {}, options())
    expect(first.backend).toMatchObject({ kind: 'cpu', fellBack: true, reason: 'previous-failure' })
    expect(getLlama.mock.calls.map(([o]) => o.gpu)).toEqual([false])
    expect(existsSync(guard())).toBe(true) // still there: "auto" does not clear it

    getLlama.mockClear()
    const explicit = await openLlama(getLlama, 'vulkan', {}, options())
    expect(explicit.backend).toMatchObject({ kind: 'vulkan', fellBack: false })

    note(Date.now() - 8 * 24 * 3600 * 1000)
    getLlama.mockClear()
    const stale = await openLlama(getLlama, 'auto', {}, options())
    expect(stale.backend.kind).toBe('vulkan')
  })

  it('does not take a note of a process that is still running (or this one) for a crash', () => {
    writeFileSync(guard(), JSON.stringify({ pid: process.pid, at: Date.now(), requested: 'auto' }))
    expect(gpuRunInterrupted(dir)).toBe(false)
    writeFileSync(guard(), JSON.stringify({ pid: process.ppid, at: Date.now(), requested: 'auto' }))
    expect(gpuRunInterrupted(dir)).toBe(false)
    writeFileSync(guard(), 'not json')
    expect(gpuRunInterrupted(dir)).toBe(false)
    expect(existsSync(guard())).toBe(false)
    clearGpuGuard(dir) // nothing there: must not throw
  })

  it('on a normal stop removes only the note this process left, not the one of an earlier crash', async () => {
    const getLlama = vi.fn(async (o: { gpu?: unknown }) => (o.gpu === false ? cpu() : vulkan()))
    writeFileSync(guard(), JSON.stringify({ pid: 2 ** 22 + 99, at: Date.now(), requested: 'auto' }))
    await openLlama(getLlama, 'auto', {}, options())
    releaseOwnGuard() // this process wrote nothing: the earlier note stays
    expect(existsSync(guard())).toBe(true)
    await openLlama(getLlama, 'vulkan', {}, options()) // the explicit retry replaces it with its own
    releaseOwnGuard()
    expect(existsSync(guard())).toBe(false)
  })

  it('still serves "cpu" exactly as before and records it', async () => {
    const getLlama = vi.fn(async () => cpu())
    const { backend } = await openLlama(getLlama, false, {}, options())
    expect(backend).toEqual({ kind: 'cpu', requested: 'cpu', fellBack: false })
    expect(existsSync(guard())).toBe(false)
  })
})

describe('createOutgoing', () => {
  it('lets go of the crash guard as soon as a stop is requested, not when the host finally exits', () => {
    const release = vi.fn()
    const out = createOutgoing(() => undefined, vi.fn(), release)
    out.track({ id: 'a', type: 'ping' })
    expect(release).not.toHaveBeenCalled()
    out.track({ id: 'b', type: 'shutdown' })
    expect(release).toHaveBeenCalledOnce()
  })

  const gpu = { kind: 'vulkan', requested: 'auto', fellBack: false } as const
  const status = (loaded: boolean) =>
    ({ id: 'a', type: 'status', loaded, busy: false, rssBytes: 1 }) as const

  it('adds the opened backend to the status of a loaded model only', () => {
    const out = createOutgoing(() => gpu, vi.fn())
    expect(out.wrap(status(true))).toMatchObject({ backend: gpu })
    expect(out.wrap(status(false))).not.toHaveProperty('backend')
    const mine = { ...status(true), backend: { ...gpu, kind: 'cpu' as const } }
    expect(out.wrap(mine)).toBe(mine)
    expect(createOutgoing(() => undefined, vi.fn()).wrap(status(true))).not.toHaveProperty(
      'backend',
    )
  })

  it('clears the crash guard only after a chat completed on a GPU backend', () => {
    const clear = vi.fn()
    const out = createOutgoing(() => gpu, clear)
    out.track({ id: 'load', type: 'load', modelPath: 'm', options: DEFAULT_LOCAL_OPTIONS })
    out.wrap({ id: 'load', type: 'done' })
    expect(clear).not.toHaveBeenCalled()
    out.track({ id: 'c1', type: 'chat', request: {} as never })
    out.wrap({ id: 'c1', type: 'error', code: 'ABORTED', message: 'x' })
    expect(clear).not.toHaveBeenCalled()
    out.track({ id: 'c2', type: 'chat', request: {} as never })
    out.wrap({ id: 'c2', type: 'done' })
    expect(clear).toHaveBeenCalledOnce()
    const onCpu = vi.fn()
    const cpuOut = createOutgoing(() => ({ ...gpu, kind: 'cpu' }), onCpu)
    cpuOut.track({ id: 'c3', type: 'chat', request: {} as never })
    cpuOut.wrap({ id: 'c3', type: 'done' })
    expect(onCpu).not.toHaveBeenCalled()
  })
})
