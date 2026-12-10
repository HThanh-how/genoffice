import { randomUUID } from 'node:crypto'
import {
  LocalLlmError,
  localOptions,
  type HostEvent,
  type HostRequest,
  type LocalChatRequest,
  type LocalOptions,
} from './protocol'
import { localErrorText } from './error-copy'

export type ClientState = 'STOPPED' | 'STARTING' | 'READY' | 'BUSY' | 'IDLE' | 'STOPPING'
export interface HostProcess {
  postMessage(message: HostRequest): void
  on(event: 'message', listener: (message: HostEvent) => void): unknown
  on(event: 'exit', listener: (code: number | null) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  kill(): unknown
}
interface Pending {
  resolve(): void
  reject(error: Error): void
  event?: ((event: HostEvent) => void) | undefined
}

export interface LocalGenerationLimits {
  /** Ceiling for a plain chat answer (default 2048): a runaway decode costs minutes of CPU. */
  maxTokens?: number
  /** Ceiling for requests that carry document-writing tools (default 4096). */
  documentMaxTokens?: number
}

const DEFAULT_CHAT_MAX_TOKENS = 2048
const DEFAULT_DOCUMENT_MAX_TOKENS = 4096
/** Tool names that write content, so the answer legitimately needs the larger ceiling. */
const DOCUMENT_TOOL = /create|insert|write|append|replace|rewrite|edit|generate|fill|update/i

function positive(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : fallback
}

/** Per-request generation ceiling: the caller's own value, never above the configured limit. */
export function generationCeiling(
  request: Pick<LocalChatRequest, 'maxTokens' | 'tools'>,
  limits: LocalGenerationLimits = {},
): number {
  const writes = request.tools.some((tool) => DOCUMENT_TOOL.test(tool.name))
  const ceiling = writes
    ? positive(limits.documentMaxTokens, DEFAULT_DOCUMENT_MAX_TOKENS)
    : positive(limits.maxTokens, DEFAULT_CHAT_MAX_TOKENS)
  return Math.min(positive(request.maxTokens, ceiling), ceiling)
}

/** No Electron dependency: utilityProcess and child_process adapters implement the same interface. */
export class LocalLlmClient {
  state: ClientState = 'STOPPED'
  private process: HostProcess | undefined
  private exitPromise: Promise<void> | undefined
  private stopping: Promise<void> | undefined
  private starting: Promise<void> | undefined
  private loaded = false
  private pending = new Map<string, Pending>()
  private idleTimer?: ReturnType<typeof setTimeout>
  private options: LocalOptions
  private claimed = false
  private activeFinished: Promise<void> = Promise.resolve()
  private cancelling = false

  constructor(
    private readonly spawn: () => HostProcess,
    private readonly modelPath: string,
    options?: Partial<LocalOptions>,
    private readonly shutdownTimeoutMs = 5000,
    private readonly limits: LocalGenerationLimits = {},
  ) {
    this.options = localOptions(options)
  }

  private request(message: HostRequest, event?: (event: HostEvent) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      this.pending.set(message.id, { resolve, reject, event })
      try {
        this.process!.postMessage(message)
      } catch (error) {
        this.pending.delete(message.id)
        reject(error)
      }
    })
  }

  private async start(): Promise<void> {
    if (this.stopping) await this.stopping
    if (this.loaded) return
    if (this.starting) return this.starting
    this.state = 'STARTING'
    this.starting = (async () => {
      if (!this.process) {
        const child = this.spawn()
        this.process = child
        this.exitPromise = new Promise<void>((resolve) => {
          child.on('exit', (code) => {
            if (this.process === child) {
              this.process = undefined
              this.loaded = false
              this.state = 'STOPPED'
              for (const pending of this.pending.values())
                pending.reject(
                  new LocalLlmError(
                    'NATIVE_CRASH',
                    `Local native host exited (${code}). Retry to restart it.`,
                  ),
                )
              this.pending.clear()
            }
            resolve()
          })
        })
        child.on('error', (error) => {
          for (const pending of this.pending.values())
            pending.reject(new LocalLlmError('NATIVE_CRASH', error.message))
          this.pending.clear()
          child.kill()
        })
        child.on('message', (message) => {
          const pending = this.pending.get(message.id)
          if (!pending) return
          try {
            pending.event?.(message)
          } catch (error) {
            this.pending.delete(message.id)
            pending.reject(error instanceof Error ? error : new Error(String(error)))
            child.postMessage({ id: randomUUID(), type: 'abort', requestId: message.id })
            return
          }
          if (message.type === 'error' || message.type === 'done') {
            this.pending.delete(message.id)
            if (message.type === 'error')
              pending.reject(new LocalLlmError(message.code, message.message))
            else pending.resolve()
          }
        })
      }
      await this.request({
        id: randomUUID(),
        type: 'load',
        modelPath: this.modelPath,
        options: this.options,
      })
      if (this.stopping || !this.process)
        throw new LocalLlmError('ABORTED', 'Local startup cancelled')
      this.loaded = true
      this.state = 'READY'
    })()
      .catch(async (error) => {
        // Failed loads release the native host before a retry is allowed.
        await this.shutdown()
        throw error
      })
      .finally(() => {
        this.starting = undefined
      })
    return this.starting
  }

  async chat(
    request: LocalChatRequest,
    event: (event: HostEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    // Cancellation is asynchronous in the native host. A replacement request
    // waits for its acknowledgement (or forced host exit), never for an active
    // non-cancelled chat. Re-check after waiting so two replacements cannot race.
    while (this.cancelling) await this.activeFinished
    if (this.claimed)
      throw new LocalLlmError(
        'BUSY',
        localErrorText('BUSY', 'Local model is busy. Wait for the current request to finish.'),
      )
    if (signal?.aborted) throw new LocalLlmError('ABORTED', 'Local request cancelled')
    this.claimed = true
    let release!: () => void
    this.activeFinished = new Promise<void>((resolve) => {
      release = resolve
    })
    clearTimeout(this.idleTimer)
    const id = randomUUID()
    let abortTimer: ReturnType<typeof setTimeout> | undefined
    const abort = () => {
      if (this.cancelling) return
      this.cancelling = true
      if (this.state === 'STARTING') void this.shutdown()
      else {
        this.process?.postMessage({ id: randomUUID(), type: 'abort', requestId: id })
        // A stalled native decode must not keep consuming CPU after cancellation.
        abortTimer = setTimeout(() => {
          if (this.pending.has(id)) void this.shutdown()
        }, 2000)
      }
    }
    signal?.addEventListener('abort', abort, { once: true })
    let callbackError: unknown
    try {
      await this.start()
      if (signal?.aborted) throw new LocalLlmError('ABORTED', 'Local request cancelled')
      this.state = 'BUSY'
      await this.request(
        {
          id,
          type: 'chat',
          request: { ...request, maxTokens: generationCeiling(request, this.limits) },
        },
        (message) => {
          if (callbackError || signal?.aborted) return
          try {
            event(message)
          } catch (error) {
            callbackError = error
            abort()
          }
        },
      )
      if (callbackError) throw callbackError
    } catch (error) {
      if (signal?.aborted) throw new LocalLlmError('ABORTED', 'Local request cancelled')
      if (callbackError) throw callbackError
      if (error instanceof LocalLlmError) {
        const text = localErrorText(error.code, error.message)
        if (text !== error.message) throw new LocalLlmError(error.code, text)
      }
      throw error
    } finally {
      clearTimeout(abortTimer)
      signal?.removeEventListener('abort', abort)
      this.claimed = false
      this.cancelling = false
      release()
      if (this.process && this.state !== 'STOPPING') {
        this.state = 'IDLE'
        this.idleTimer = setTimeout(() => {
          if (!this.claimed) void this.unload().catch(() => this.shutdown())
        }, this.options.keepHotMinutes * 60_000)
        this.idleTimer.unref?.()
      }
    }
  }

  async unload(): Promise<void> {
    clearTimeout(this.idleTimer)
    if (this.claimed)
      throw new LocalLlmError('BUSY', localErrorText('BUSY', 'Cannot unload during a request'))
    if (this.starting) await this.starting
    if (this.process && this.loaded) {
      await this.request({ id: randomUUID(), type: 'unload' })
      this.loaded = false
      this.state = 'IDLE'
    }
  }

  shutdown(): Promise<void> {
    if (this.stopping) return this.stopping
    clearTimeout(this.idleTimer)
    const child = this.process
    if (!child) {
      this.state = 'STOPPED'
      return Promise.resolve()
    }
    this.state = 'STOPPING'
    this.stopping = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        // Resolve only on the exit event, including after the timeout's forced termination.
        timer = setTimeout(() => child.kill(), this.shutdownTimeoutMs)
        try {
          child.postMessage({ id: randomUUID(), type: 'shutdown' })
        } catch {
          child.kill()
        }
        await this.exitPromise
      } finally {
        clearTimeout(timer)
        this.loaded = false
        this.state = 'STOPPED'
        this.stopping = undefined
      }
    })()
    return this.stopping
  }
}
