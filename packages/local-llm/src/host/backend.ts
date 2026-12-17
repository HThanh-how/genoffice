import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Llama, LlamaOptions } from 'node-llama-cpp'
import { availableMemoryBytes } from './memory'
import type { BackendInfo } from '../protocol'

type GetLlama = (options: LlamaOptions) => Promise<Llama>
type Gpu = LlamaOptions['gpu']
type Requested = BackendInfo['requested']

const GiB = 1024 ** 3
/**
 * Free RAM the GPU path wants before it is used. The model is the same 1.1 GB, but on an iGPU the
 * weights, the KV cache and the Vulkan compute buffers all live in system memory and the process
 * ends up about 0.7 GiB heavier than on the CPU (measured on a Radeon 780M: free RAM fell by 2.6 GiB
 * after loading with Vulkan against 1.9 GiB with the CPU, at a 32768-token window). The host
 * already refuses to start under 2.5 GiB free; the GPU path needs that plus the difference.
 */
export const GPU_MIN_AVAILABLE_BYTES = 3.25 * GiB
/** Normal Vulkan start-up is about 1.5 s; a driver that has not answered in this long is not going to. */
export const GPU_INIT_TIMEOUT_MS = 45_000
/** A guard left behind this long ago no longer says anything about the machine as it is now. */
const GUARD_MAX_AGE_MS = 7 * 24 * 3600 * 1000

/** node-llama-cpp's NoBinaryFoundError, matched by name so the check also works across a bundle boundary. */
export function isNoBinaryFound(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'NoBinaryFoundError' || error.constructor?.name === 'NoBinaryFoundError')
  )
}

export interface OpenOptions {
  /** How long a GPU backend may take to open before the CPU is used instead. */
  gpuTimeoutMs?: number
  /** Where the crash guard lives; the temp directory of the host process by default. */
  guardDir?: string
  /** Memory the model could use right now. */
  availableBytes?: () => number
  now?: () => number
}

export interface OpenedLlama {
  llama: Llama
  /** True when the CPU request had to be served by the only backend the package ships (Apple Silicon). */
  backendFallback: boolean
  backend: BackendInfo
}

let current: BackendInfo | undefined
/** What the last successful `openLlama` opened; absent until a model has been requested. */
export const currentBackend = (): BackendInfo | undefined => current

// ---------------------------------------------------------------------------------------------
// Crash guard. A native crash (driver bug, access violation inside Vulkan) takes the host process
// down with it and nothing in-process can catch that, so the next start would walk into the same
// crash and the person would see "native host exited" on every message. The host leaves a note
// before it opens a GPU backend and removes it only once a whole chat has completed on it (or the
// host stops normally). A note whose process is gone means the GPU run never finished: "auto" then
// stays on the CPU. Choosing "vulkan" explicitly is the way to try again.
// ---------------------------------------------------------------------------------------------

interface GuardNote {
  pid: number
  at: number
  requested: Requested
}
const guardFile = (dir: string) => join(dir, 'genoffice-local-llm-gpu.guard')

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** True when an earlier GPU run on this machine never finished and its process is gone. */
export function gpuRunInterrupted(dir: string = tmpdir(), now: number = Date.now()): boolean {
  const file = guardFile(dir)
  if (!existsSync(file)) return false
  try {
    const note = JSON.parse(readFileSync(file, 'utf8')) as Partial<GuardNote>
    if (typeof note.pid !== 'number' || typeof note.at !== 'number') throw new Error('malformed')
    if (now - note.at > GUARD_MAX_AGE_MS) throw new Error('stale')
    // a process that is still running (another host, or this one reloading) did not crash
    return note.pid !== process.pid && !processAlive(note.pid)
  } catch {
    rmSync(file, { force: true })
    return false
  }
}

/** The note this process left, if any: a host that stops normally removes its own and nobody else's. */
let ownGuard: string | undefined

function leaveGuard(dir: string, requested: Requested, now: number): void {
  try {
    writeFileSync(guardFile(dir), JSON.stringify({ pid: process.pid, at: now, requested }))
    ownGuard = dir
  } catch {
    // an unwritable temp directory only costs the crash guard, never the chat
  }
}

/** The GPU backend got through a whole chat (or the host stopped normally): forget the note. */
export function clearGpuGuard(dir: string = tmpdir()): void {
  ownGuard = undefined
  try {
    rmSync(guardFile(dir), { force: true })
  } catch {
    // nothing to clean up
  }
}

/** On a normal stop: remove the note this process left, but keep the one of an earlier crash. */
export function releaseOwnGuard(): void {
  if (ownGuard !== undefined) clearGpuGuard(ownGuard)
}

// ---------------------------------------------------------------------------------------------

class GpuInitTimeout extends Error {
  constructor(ms: number) {
    super(`GPU backend did not start within ${ms} ms`)
    this.name = 'GpuInitTimeout'
  }
}

const kindOf = (llama: Llama): BackendInfo['kind'] =>
  llama.gpu === false || llama.gpu === undefined ? 'cpu' : (llama.gpu as BackendInfo['kind'])

async function deviceName(llama: Llama): Promise<string | undefined> {
  try {
    if (typeof llama.getGpuDeviceNames !== 'function') return undefined
    return (await llama.getGpuDeviceNames())[0]
  } catch {
    return undefined
  }
}

function requestedOf(gpu: Gpu): Requested {
  return gpu === false ? 'cpu' : gpu === 'vulkan' ? 'vulkan' : 'auto'
}

/**
 * Open the native backend the person asked for.
 *
 * "CPU only" (`gpu: false`) needs a CPU build of llama.cpp, and the prebuilt package shipped for
 * Apple Silicon is Metal-only: with building disabled that request fails with NoBinaryFoundError
 * on every M-series Mac, so the default setting would leave the local model unusable there. When
 * no CPU build exists the available backend is opened instead; the caller keeps every layer on the
 * CPU (gpuLayers 0), so the choice of "CPU" still holds for where the model runs.
 *
 * "auto" and "vulkan" must never leave the person without a working chat: when the GPU backend
 * fails to open, does not answer within `gpuTimeoutMs`, a previous GPU run never finished, or the
 * machine is short of memory for it, the CPU backend is opened instead and `backend` says so.
 * node-llama-cpp already probes a GPU binary in a throw-away process before it loads it, which is
 * what keeps a bad driver from taking this process down at load time.
 */
export async function openLlama(
  getLlama: GetLlama,
  gpu: Gpu,
  base: Omit<LlamaOptions, 'gpu'>,
  options: OpenOptions = {},
): Promise<OpenedLlama> {
  const requested = requestedOf(gpu)
  const dir = options.guardDir ?? tmpdir()
  const now = options.now ?? Date.now
  const remember = (backend: BackendInfo, llama: Llama, backendFallback: boolean): OpenedLlama => {
    current = backend
    return { llama, backendFallback, backend }
  }

  if (requested === 'cpu') {
    try {
      const llama = await getLlama({ ...base, gpu })
      return remember({ kind: 'cpu', requested, fellBack: false }, llama, false)
    } catch (error) {
      if (!isNoBinaryFound(error)) throw error
      const llama = await getLlama({ ...base, gpu: 'auto' })
      return remember({ kind: 'cpu', requested, fellBack: false }, llama, true)
    }
  }

  const cpu = async (reason: NonNullable<BackendInfo['reason']>): Promise<OpenedLlama> =>
    remember(
      { kind: 'cpu', requested, fellBack: true, reason },
      await getLlama({ ...base, gpu: false }),
      false,
    )

  // an explicit "vulkan" is the person trying again, so only "auto" honours an unfinished earlier run
  if (requested === 'auto' && gpuRunInterrupted(dir, now())) return cpu('previous-failure')
  const available = (options.availableBytes ?? availableMemoryBytes)()
  if (available < GPU_MIN_AVAILABLE_BYTES) return cpu('low-memory')

  leaveGuard(dir, requested, now())
  let llama: Llama
  try {
    llama = await openWithTimeout(
      getLlama({ ...base, gpu }),
      options.gpuTimeoutMs ?? GPU_INIT_TIMEOUT_MS,
    )
  } catch (error) {
    // the failure was caught here, so it was not a crash
    clearGpuGuard(dir)
    return cpu(error instanceof GpuInitTimeout ? 'init-timeout' : 'init-failed')
  }
  const kind = kindOf(llama)
  if (kind === 'cpu') {
    // "auto" found no usable GPU: this is the CPU doing what it was always going to do
    clearGpuGuard(dir)
    return remember({ kind, requested, fellBack: false }, llama, false)
  }
  const device = await deviceName(llama)
  return remember({ kind, requested, fellBack: false, ...(device ? { device } : {}) }, llama, false)
}

/** Resolves with the backend, or rejects when it takes longer than `ms`; a late result is disposed of, not leaked. */
function openWithTimeout(promise: Promise<Llama>, ms: number): Promise<Llama> {
  return new Promise<Llama>((resolve, reject) => {
    let gaveUp = false
    const timer = setTimeout(() => {
      gaveUp = true
      reject(new GpuInitTimeout(ms))
    }, ms)
    promise.then(
      (llama) => {
        clearTimeout(timer)
        if (gaveUp) void llama.dispose().catch(() => {})
        else resolve(llama)
      },
      (error: unknown) => {
        clearTimeout(timer)
        if (!gaveUp) reject(error instanceof Error ? error : new Error(String(error)))
      },
    )
  })
}
