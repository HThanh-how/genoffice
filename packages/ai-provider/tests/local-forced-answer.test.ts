import { describe, expect, it, vi } from 'vitest'
import {
  AgentLoop,
  LOCAL_LOOP_GUARDS,
  composeSkills,
  createDocumentMemorySkill,
  createKnowledgeBaseSkill,
  type AgentStreamRequest,
  type AgentTransport,
} from '@genoffice/agent-core'
import type { HostEvent } from '@genoffice/local-llm/protocol'
import { setLocalChatTransport, streamLocal, type LocalChatTransport } from '../src/local'
import { defaultAiSettings } from '../src/providers'
import type { LocalChatRequest } from '@genoffice/local-llm'

// The agent loop ends a run of useless tool rounds with a turn that grants no tools. That turn
// must keep the prompt text of the turns before it and must not show tool-call turns to the model.

const config = defaultAiSettings().providers.local

function homeSkill() {
  const kb = createKnowledgeBaseSkill({
    listFiles: () => [
      { path: 'D:\\Ho so\\A.docx', folder: 'Ho so', name: 'A.docx', ext: 'docx', sizeBytes: 10 },
    ],
    search: async () => [],
    read: async () => ({ text: '', totalChars: 0, offset: 0 }),
    alsoCitable: () => [],
  })
  const memory = createDocumentMemorySkill({
    documentMemorySearch: async () => ({ hits: [], pending: 0, errors: 0, modelState: 'ready' }),
    documentMemoryRead: async () => ({
      path: '',
      name: '',
      location: '',
      text: '',
      verified: false,
    }),
    documentMemoryOpen: async () => ({ ok: true, name: '', path: '' }),
  } as never)
  return composeSkills('home', '', [memory, kb])
}

describe('forced answer turn of the local chat', () => {
  it('sends the same prompt text, tool rounds as plain text and the reminder last', async () => {
    const sent: LocalChatRequest[] = []
    const script: ((emit: (event: HostEvent) => void) => void)[] = [
      (emit) => {
        emit({
          id: 't',
          type: 'toolcall',
          call: { id: 'a', name: 'search_knowledge_base', input: { query: 'doanh thu' } },
        })
        emit({ id: 't', type: 'done', stopReason: 'functionCall' })
      },
      (emit) => {
        emit({
          id: 't',
          type: 'toolcall',
          call: { id: 'b', name: 'search_knowledge_base', input: { query: 'revenue' } },
        })
        emit({ id: 't', type: 'done', stopReason: 'functionCall' })
      },
      (emit) => {
        emit({ id: 't', type: 'text', text: 'Không tìm thấy tệp doanh thu.' })
        emit({ id: 't', type: 'done', stopReason: 'eogToken' })
      },
    ]
    let turn = 0
    const local: LocalChatTransport = async (_c, request, emit) => {
      sent.push(structuredClone(request))
      script[turn++]?.(emit)
    }
    setLocalChatTransport(local)
    const transport: AgentTransport = {
      loopGuards: () => LOCAL_LOOP_GUARDS,
      stream(request: AgentStreamRequest, cb) {
        const controller = new AbortController()
        streamLocal(config, request.system, request.messages, request.tools, 256, {
          signal: controller.signal,
          onDelta: cb.onDelta,
          onToolCall: cb.onToolCall,
        }).then(cb.onDone, (error) => cb.onError(String(error)))
        return { cancel: () => controller.abort() }
      },
    }
    const events = { onDone: vi.fn(), onError: vi.fn(), onText: vi.fn(), onToolExecuted: vi.fn() }
    const loop = new AgentLoop({ transport, skill: homeSkill(), events })
    loop.run('tìm file doanh thu')
    await vi.waitFor(() => expect(events.onDone).toHaveBeenCalled(), { timeout: 3000 })
    setLocalChatTransport(undefined)

    expect(events.onError).not.toHaveBeenCalled()
    expect(sent.length).toBe(3)
    const [first, second, forced] = sent as [LocalChatRequest, LocalChatRequest, LocalChatRequest]
    expect(first.tools.length).toBeGreaterThan(0)
    expect(first.prefix).toBe('default')
    expect(second.system).toBe(first.system)
    // the forced turn: no tools, the very same instructions, the reminder as the last message
    expect(forced.tools).toEqual([])
    expect(forced.system).toBe(first.system)
    expect(forced.messages.at(-1)).toMatchObject({
      role: 'user',
      text: expect.stringContaining('Tool gathering has stopped'),
    })
    expect(JSON.stringify(forced.messages)).not.toContain('toolCalls')
    expect(forced.messages.some((m) => m.role === 'tool')).toBe(false)
    expect(forced.messages[1]).toMatchObject({
      role: 'assistant',
      text: expect.stringContaining('search_knowledge_base {"query":"revenue"} returned'),
    })
    expect(events.onDone.mock.calls[0]![0].text).toBe('Không tìm thấy tệp doanh thu.')
  })
})
