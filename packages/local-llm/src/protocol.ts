export type LocalErrorCode =
  | 'MODEL_MISSING'
  | 'MODEL_CHECKSUM'
  | 'MODEL_SIZE'
  | 'INSUFFICIENT_RAM'
  | 'NATIVE_CRASH'
  | 'ABORTED'
  | 'CONTEXT_OVERFLOW'
  | 'BUSY'
  | 'NOT_READY'
  | 'INVALID_TOOL'
  | 'RUNTIME'

export class LocalLlmError extends Error {
  constructor(
    readonly code: LocalErrorCode,
    message: string,
  ) {
    super(message)
    this.name = code === 'ABORTED' ? 'AbortError' : 'LocalLlmError'
  }
}

/** What the native host really opened, as opposed to what Settings asked for. */
export interface BackendInfo {
  /** Backend that is running the model: the CPU build, or the GPU API of the prebuilt package. */
  kind: 'cpu' | 'vulkan' | 'cuda' | 'metal'
  /** GPU the backend runs on, e.g. "AMD Radeon 780M Graphics"; absent on the CPU. */
  device?: string | undefined
  /** The "gpu" setting that was requested ('cpu' is also what a bare `false` means). */
  requested: 'cpu' | 'auto' | 'vulkan'
  /** True when the request could not be honoured and the model runs on another backend. */
  fellBack: boolean
  /** Why: 'init-failed' | 'init-timeout' | 'previous-failure' | 'low-memory'; absent when nothing fell back. */
  reason?: 'init-failed' | 'init-timeout' | 'previous-failure' | 'low-memory' | undefined
}

export interface LocalOptions {
  gpu: 'cpu' | 'auto' | 'vulkan'
  threads: number
  contextSize: number
  keepHotMinutes: number
  thinking: boolean
  autoDownload: boolean
  /** narrow the granted tools to the request's intent and shorten the prompt (local chat only) */
  toolRouting: boolean
  /** evaluate the stable prompt prefix while idle so the first question starts at once */
  prewarm: boolean
}

export const DEFAULT_LOCAL_OPTIONS: LocalOptions = {
  // "auto" opens the GPU backend when the machine has a working driver and falls back to the CPU on
  // any failure (host/backend.ts). Measured on a Radeon 780M: prompt processing 6x faster than 6 CPU
  // threads (about 900 against 140 tokens/s), first answer 11-19 s against 27-37 s. Someone who chose a
  // backend keeps it: only an absent or unreadable setting takes this value.
  gpu: 'auto',
  threads: 6,
  contextSize: 32768,
  keepHotMinutes: 10,
  thinking: false,
  autoDownload: true,
  toolRouting: true,
  prewarm: true,
}

export function localOptions(value?: Partial<LocalOptions>): LocalOptions {
  const bounded = (n: unknown, fallback: number, min: number, max: number) =>
    typeof n === 'number' && Number.isFinite(n)
      ? Math.max(min, Math.min(max, Math.floor(n)))
      : fallback
  return {
    gpu:
      value?.gpu === 'cpu' || value?.gpu === 'auto' || value?.gpu === 'vulkan'
        ? value.gpu
        : DEFAULT_LOCAL_OPTIONS.gpu,
    threads: bounded(value?.threads, DEFAULT_LOCAL_OPTIONS.threads, 1, 64),
    contextSize: bounded(value?.contextSize, 32768, 2048, 32768),
    keepHotMinutes: bounded(value?.keepHotMinutes, 10, 0, 120),
    thinking: value?.thinking === true,
    autoDownload: value?.autoDownload !== false,
    toolRouting: value?.toolRouting !== false,
    prewarm: value?.prewarm !== false,
  }
}

export interface LocalTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}
export interface LocalToolCall {
  id: string
  name: string
  input: Record<string, unknown>
}
export type LocalMessage =
  | { role: 'user'; text: string }
  | {
      role: 'assistant'
      text: string
      reasoning?: string | undefined
      toolCalls?: LocalToolCall[] | undefined
    }
  | {
      role: 'tool'
      results: { id: string; name: string; output: string; isError?: boolean | undefined }[]
    }
export interface LocalChatRequest {
  system: string
  messages: LocalMessage[]
  tools: LocalTool[]
  maxTokens: number
  thinking?: boolean
  /**
   * Evaluate the stable prompt prefix (system + tools) and stop: nothing is generated and no
   * messages are needed. Old hosts ignore the field and see an ordinary request.
   */
  prewarm?: boolean
  /** the tool set is the default one every ordinary question starts from (kept to prewarm it again) */
  prefix?: 'default'
  sampling?: Partial<{
    temperature: number
    topK: number
    topP: number
    minP: number
    repeatPenalty: number
  }>
}
export type HostRequest =
  | { id: string; type: 'load'; modelPath: string; options: LocalOptions }
  | { id: string; type: 'chat'; request: LocalChatRequest }
  | { id: string; type: 'abort'; requestId: string }
  | { id: string; type: 'unload' | 'status' | 'ping' | 'shutdown' }
export interface LocalUsage {
  inputTokens: number
  outputTokens: number
  evaluatedPromptTokens: number
  thoughtTokens: number
  elapsedMs: number
  ttftMs: number | null
  rssBytes: number
}
export type HostEvent =
  | { id: string; type: 'text' | 'thought'; text: string }
  | { id: string; type: 'toolcall'; call: LocalToolCall }
  | { id: string; type: 'usage'; usage: LocalUsage }
  | { id: string; type: 'done'; stopReason?: string }
  | {
      id: string
      type: 'status'
      loaded: boolean
      busy: boolean
      contextSize?: number
      /** Set once the native backend is open; absent from hosts that predate it. */
      backend?: BackendInfo
      loadTimings?: { verifyMs: number; backendMs: number; modelMs: number; contextMs: number }
      rssBytes: number
    }
  | { id: string; type: 'error'; code: LocalErrorCode; message: string }

/** Both the host and provider enforce the exact per-turn grant. Never synthesize arguments. */
export function validateLocalToolCall(call: LocalToolCall, tools: readonly LocalTool[]): void {
  if (!tools.some((tool) => tool.name === call.name))
    throw new LocalLlmError('INVALID_TOOL', `Tool is not granted: ${call.name}`)
  if (!call.input || typeof call.input !== 'object' || Array.isArray(call.input))
    throw new LocalLlmError('INVALID_TOOL', 'Tool arguments must be an object')
  if (
    call.name === 'deleteBlocks' &&
    (!call.input.target ||
      typeof call.input.target !== 'object' ||
      Array.isArray(call.input.target) ||
      Object.keys(call.input.target).length === 0)
  ) {
    throw new LocalLlmError('INVALID_TOOL', 'deleteBlocks requires an explicit target')
  }
}
