import type {
  AgentStreamRequest,
  AgentTokenUsage,
  AgentToolCall,
  AgentToolDef,
  AgentTransport,
  AgentMessage,
  LoopGuardLimits,
} from './types'

/**
 * One streamed chunk pushed back over an Electron IPC bridge. Structurally
 * identical to ai-provider's AiStreamChunk; declared here so this package
 * stays dependency-free.
 */
export interface IpcStreamChunk {
  requestId: string
  /** 'ping' = wire-level keepalive; re-arms the silence watchdog and carries no payload;
   * 'reasoning' = model thinking delta (text carries it) */
  type: 'delta' | 'reasoning' | 'tool-call' | 'usage' | 'done' | 'error' | 'ping'
  text?: string
  toolCall?: AgentToolCall
  error?: string
  /** machine-readable error cause; maps to the localized timeout/credits/network/overloaded/quota/auth/region message */
  errorCode?: 'timeout' | 'credits' | 'network' | 'overloaded' | 'quota' | 'auth' | 'region'
  /** with errorCode 'quota': epoch ms when the exhausted quota is expected back, when known */
  errorResetAt?: number
  /** normalized stop reason on 'done' ('max_tokens' = cut off by the token limit) */
  stopReason?: string
  /** tokens the provider billed for this turn, carried on 'usage' (always sent before 'done') */
  usage?: AgentTokenUsage
}

/** The request forwarded to the main process to start one streaming turn. */
export interface IpcStreamStart<S> {
  requestId: string
  /** Stable for the lifetime of one renderer-side transport. Providers with
   * native conversations can reuse it across the tool loop and follow-ups. */
  sessionId: string
  settings: S
  system: string
  messages: AgentMessage[]
  tools: AgentToolDef[]
}

/**
 * Renderer-side silence watchdog: the main process re-arms it with keepalive
 * pings on wire activity, so firing means the turn is dead (main-process stall,
 * lost chunks) and the run must fail instead of leaving the UI busy forever.
 * Longer than the main-process idle timeout (180s) so that one (localized) wins.
 */
export const IPC_STREAM_SILENCE_TIMEOUT_MS = 240_000

export interface IpcTransportOptions<S> {
  /** Optional session or correlation identifier (or dynamic resolver function) */
  sessionId?: string | (() => string)
  /** Optional hook notified with the authoritative requestId and sessionId before an attempt starts */
  onAttemptStarted?: (context: { requestId: string; sessionId: string }) => void
  /** subscribe to stream chunks; returns the unsubscribe function */
  onStream(listener: (chunk: IpcStreamChunk) => void): () => void
  /** forward the start request to the main process; a returned promise reports handler failure */
  start(request: IpcStreamStart<S>): void | Promise<unknown>
  /** abort the in-flight turn in the main process */
  cancel(requestId: string): void
  getSettings(): S
  /** Optional per-turn routing and safe retry before any model output reaches the loop. */
  route?: {
    /** Restrict this route's preparation, timeouts, retries, and hooks to matching settings. */
    appliesTo?(settings: S): boolean
    prepare(settings: S, request?: AgentStreamRequest): S
    /** Deadline for the first useful model output; wire keepalives do not satisfy it. */
    firstContentTimeoutMs?: number
    /** Resume text after a transient overload; never replay an emitted tool call. */
    continuePartialTextOnOverload?: boolean
    /** Upper bound for all retries and fallbacks in this streaming turn. */
    maxDurationMs?: number
    maxAttempts?: number
    /** Return a short delay to retry the same model before falling back. */
    retry?(
      settings: S,
      error: string,
      emitted: boolean,
      errorCode?: IpcStreamChunk['errorCode'],
    ): number | null
    fallback(
      settings: S,
      error: string,
      emitted: boolean,
      errorCode?: IpcStreamChunk['errorCode'],
    ): S | null
    onAttempt?(settings: S, requestId: string, request: AgentStreamRequest): void
    onUsage?(settings: S, requestId: string, usage: NonNullable<IpcStreamChunk['usage']>): void
    onToolCall?(settings: S, requestId: string, toolName: string): void
    onResult?(
      settings: S,
      requestId: string,
      outcome: {
        status: 'ok' | 'error' | 'cancelled'
        error?: string
        errorCode?: IpcStreamChunk['errorCode']
      },
    ): void
    onExhausted?(settings: S, reason: 'deadline' | 'attempt_limit'): void
  }
  /** localized fallback when an error chunk carries no message */
  unknownErrorText(): string
  /** localized message for timeouts (errorCode 'timeout' and the silence watchdog) */
  timeoutErrorText?(): string
  /** localized message for exhausted credits (errorCode 'credits') */
  creditsErrorText?(): string
  /** localized message for network connectivity failures (errorCode 'network') */
  networkErrorText?(): string
  /** localized message for capacity/rate-limit failures (errorCode 'overloaded') */
  overloadedErrorText?(): string
  /** localized message for an exhausted account quota (errorCode 'quota'); `resetAt` = epoch ms it comes back, if known */
  quotaErrorText?(resetAt?: number): string
  /** localized message for a signed-out / expired CLI session (errorCode 'auth') */
  authErrorText?(): string
  /** localized message when the vendor refuses the request origin (errorCode 'region') */
  regionErrorText?(): string
}

/**
 * When the local model's conversation is summarized. The default budget (256 KB, about 80k tokens)
 * is far beyond the model's window, so the history would never be compacted before the request
 * outgrew it. The window minus what every request carries anyway (instructions, tool definitions,
 * document context) and an answer is what the history may use; bytes are counted at about 2.5 per
 * token because Vietnamese and CJK text is multi-byte. Compaction starts at 80% of that and keeps
 * the most recent third.
 */
export function localCompactionBudget(contextSize: unknown): {
  maxBytes: number
  keepRecentBytes: number
} {
  const window =
    typeof contextSize === 'number' && Number.isFinite(contextSize)
      ? Math.min(32768, Math.max(2048, Math.floor(contextSize)))
      : 32768
  const historyTokens = Math.max(1500, window - 5000 - 1500)
  const bytes = historyTokens * 2.5
  return {
    maxBytes: Math.max(6 * 1024, Math.floor(bytes * 0.8)),
    keepRecentBytes: Math.max(3 * 1024, Math.floor(bytes * 0.35)),
  }
}

/**
 * Strict loop guards for the on-device model. Measured on the 2B local model: with the
 * tools still offered it called them again 13 rounds in a row after an empty result,
 * repeated an identical call, and ran a plain answer on to the token ceiling. So a
 * third silent tool round, a second failed/empty round, any repeated read-only call,
 * runaway or looping text each end tool use and demand a written answer.
 */
export const LOCAL_LOOP_GUARDS: LoopGuardLimits = {
  maxToolTurnsWithoutText: 3,
  maxUnproductiveToolTurns: 2,
  maxIdenticalToolCalls: 1,
  forceTextOnDuplicate: true,
  // 2048 generated tokens (the local ceiling) are at most about 8k characters; twice that is a runaway
  maxTextChars: 16 * 1024,
  repeatedPassageCopies: 3,
  structuredToolFailures: true,
}

/**
 * AgentTransport over an Electron IPC bridge: the main process talks to the
 * LLM providers (avoids renderer CORS) and streams chunks back per requestId.
 * Each app wires in its own preload bridge and i18n via the options.
 */
export function createIpcTransport<S>(options: IpcTransportOptions<S>): AgentTransport {
  const timeoutText = () => options.timeoutErrorText?.() ?? options.unknownErrorText()
  const resolveSessionId = () =>
    typeof options.sessionId === 'function'
      ? options.sessionId()
      : (options.sessionId ?? crypto.randomUUID())
  return {
    compactionBudget() {
      const settings = options.getSettings() as {
        provider?: string
        providers?: { local?: { local?: { contextSize?: unknown } } }
      } | null
      if (settings?.provider === 'local')
        return localCompactionBudget(settings.providers?.local?.local?.contextSize)
      return settings?.provider === 'gemini'
        ? { maxBytes: 128 * 1024, keepRecentBytes: 48 * 1024 }
        : undefined
    },
    loopGuards() {
      const settings = options.getSettings() as { provider?: string } | null
      return settings?.provider === 'local' ? LOCAL_LOOP_GUARDS : undefined
    },
    stream(request: AgentStreamRequest, cb) {
      let requestId = ''
      let cancelled = false
      let silenceTimer: ReturnType<typeof setTimeout> | undefined
      let firstContentTimer: ReturnType<typeof setTimeout> | undefined
      let deadlineTimer: ReturnType<typeof setTimeout> | undefined
      let retryTimer: ReturnType<typeof setTimeout> | undefined
      let unsubscribe = () => {}
      let settled = false
      let finished = false
      let attempts = 0
      let partialText = ''
      let toolCallEmitted = false
      let attemptRequest = request
      const baseSettings = options.getSettings()
      const route =
        options.route && (!options.route.appliesTo || options.route.appliesTo(baseSettings))
          ? options.route
          : undefined
      let settings = route?.prepare(baseSettings, request) ?? baseSettings
      const settle = () => {
        settled = true
        clearTimeout(silenceTimer)
        clearTimeout(firstContentTimer)
        unsubscribe()
      }
      const finish = () => {
        finished = true
        clearTimeout(deadlineTimer)
        clearTimeout(retryTimer)
        settle()
      }
      const fail = (error: string) => {
        if (finished) return
        finish()
        cb.onError(error)
      }
      const errorText = (
        error: string,
        errorCode?: IpcStreamChunk['errorCode'],
        errorResetAt?: number,
      ) =>
        errorCode === 'timeout'
          ? timeoutText()
          : errorCode === 'credits'
            ? (options.creditsErrorText?.() ?? (error || options.unknownErrorText()))
            : errorCode === 'network'
              ? (options.networkErrorText?.() ?? (error || options.unknownErrorText()))
              : errorCode === 'overloaded'
                ? (options.overloadedErrorText?.() ?? (error || options.unknownErrorText()))
                : errorCode === 'region'
                  ? (options.regionErrorText?.() ?? (error || options.unknownErrorText()))
                  : errorCode === 'quota'
                    ? (options.quotaErrorText?.(errorResetAt) ??
                      (error || options.unknownErrorText()))
                    : errorCode === 'auth'
                      ? (options.authErrorText?.() ?? (error || options.unknownErrorText()))
                      : error || options.unknownErrorText()
      const handleError = (
        error: string,
        emitted: boolean,
        errorCode?: IpcStreamChunk['errorCode'],
        errorResetAt?: number,
      ) => {
        if (cancelled || settled || finished) return
        route?.onResult?.(settings, requestId, { status: 'error', error, errorCode })
        const canAttempt = attempts < (route?.maxAttempts ?? Infinity)
        if (!canAttempt) route?.onExhausted?.(settings, 'attempt_limit')
        const continueText =
          route?.continuePartialTextOnOverload &&
          errorCode === 'overloaded' &&
          partialText.length > 0 &&
          !toolCallEmitted
        const routedEmitted = toolCallEmitted || (emitted && !continueText)
        const prepareContinuation = () => {
          if (!continueText) return
          attemptRequest = {
            ...request,
            tools: [],
            messages: [
              ...request.messages,
              { role: 'assistant', text: partialText },
              {
                role: 'user',
                text: 'The answer was interrupted by a temporary service overload. Continue exactly from the end of the preceding answer, in the same language. Do not repeat its text. Use only the evidence already in this conversation; if evidence is insufficient, say so. Do not perform any document changes.',
              },
            ],
          }
        }
        const retryDelay = canAttempt && route?.retry?.(settings, error, routedEmitted, errorCode)
        if (typeof retryDelay === 'number' && Number.isFinite(retryDelay) && retryDelay >= 0) {
          prepareContinuation()
          settle()
          retryTimer = setTimeout(() => {
            retryTimer = undefined
            if (!cancelled) attempt()
          }, retryDelay)
          return
        }
        const next = canAttempt && route?.fallback(settings, error, routedEmitted, errorCode)
        if (next) {
          prepareContinuation()
          settle()
          settings = next
          attempt()
          return
        }
        fail(errorText(error, errorCode, errorResetAt))
      }
      if (route?.maxDurationMs) {
        deadlineTimer = setTimeout(() => {
          route?.onExhausted?.(settings, 'deadline')
          if (!settled)
            route?.onResult?.(settings, requestId, {
              status: 'error',
              error: 'AI request timed out: routing deadline',
              errorCode: 'timeout',
            })
          options.cancel(requestId)
          fail(timeoutText())
        }, route.maxDurationMs)
      }
      const attempt = (): void => {
        if (cancelled || finished) return
        requestId = crypto.randomUUID()
        const thisRequestId = requestId
        const sessionId = resolveSessionId()
        attempts++
        settled = false
        let emitted = false
        const armSilence = () => {
          clearTimeout(silenceTimer)
          silenceTimer = setTimeout(() => {
            options.cancel(requestId)
            handleError('AI request timed out: no stream activity', emitted, 'timeout')
          }, IPC_STREAM_SILENCE_TIMEOUT_MS)
        }
        if (route?.firstContentTimeoutMs) {
          firstContentTimer = setTimeout(() => {
            options.cancel(thisRequestId)
            handleError('AI request timed out: no model output', false, 'timeout')
          }, route.firstContentTimeoutMs)
        }
        unsubscribe = options.onStream((chunk) => {
          if (chunk.requestId !== thisRequestId || settled || thisRequestId !== requestId) return
          if (chunk.type === 'ping') {
            armSilence()
          } else if (chunk.type === 'delta') {
            armSilence()
            if (chunk.text) {
              emitted = true
              partialText += chunk.text
              clearTimeout(firstContentTimer)
            }
            cb.onDelta(chunk.text ?? '')
          } else if (chunk.type === 'reasoning') {
            armSilence()
            if (chunk.text) {
              emitted = true
              clearTimeout(firstContentTimer)
            }
            if (chunk.text) cb.onReasoning?.(chunk.text)
          } else if (chunk.type === 'tool-call') {
            armSilence()
            if (chunk.toolCall) {
              toolCallEmitted = true
              emitted = true
              clearTimeout(firstContentTimer)
              const routeSettings = settings as {
                provider?: string
                providers?: { gemini?: { model?: string } }
              }
              const model =
                routeSettings.provider === 'gemini'
                  ? routeSettings.providers?.gemini?.model
                  : undefined
              cb.onToolCall(model ? { ...chunk.toolCall, sourceModel: model } : chunk.toolCall)
              route?.onToolCall?.(settings, requestId, chunk.toolCall.name)
            }
          } else if (chunk.type === 'usage') {
            armSilence()
            if (chunk.usage) {
              route?.onUsage?.(settings, requestId, chunk.usage)
              cb.onUsage?.(chunk.usage)
            }
          } else if (chunk.type === 'done') {
            route?.onResult?.(settings, requestId, { status: 'ok' })
            finish()
            if (chunk.stopReason) cb.onStopReason?.(chunk.stopReason)
            cb.onDone()
          } else if (chunk.type === 'error') {
            handleError(chunk.error ?? '', emitted, chunk.errorCode, chunk.errorResetAt)
          } else {
            // A chunk kind this build predates must not kill the run; traffic proves it is alive.
            armSilence()
          }
        })
        armSilence()
        try {
          if (!cancelled && !finished) {
            options.onAttemptStarted?.({ requestId, sessionId })
          }
          route?.onAttempt?.(settings, requestId, attemptRequest)
          Promise.resolve(
            options.start({
              requestId,
              sessionId,
              settings,
              system: attemptRequest.system,
              messages: attemptRequest.messages,
              tools: attemptRequest.tools,
            }),
          ).catch((err: unknown) => {
            if (requestId === thisRequestId && !settled && !finished) {
              route?.onResult?.(settings, requestId, {
                status: 'error',
                error: err instanceof Error ? err.message : '',
              })
              fail(err instanceof Error ? err.message : options.unknownErrorText())
            }
          })
        } catch (err) {
          route?.onResult?.(settings, requestId, {
            status: 'error',
            error: err instanceof Error ? err.message : '',
          })
          fail(err instanceof Error ? err.message : options.unknownErrorText())
        }
      }
      attempt()
      return {
        cancel: () => {
          if (!finished && !settled) {
            route?.onResult?.(settings, requestId, { status: 'cancelled' })
          }
          cancelled = true
          options.cancel(requestId)
          finish()
        },
      }
    },
  }
}
