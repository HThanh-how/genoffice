import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocalLlmError, type HostEvent } from '@genoffice/local-llm/protocol'
import type { AgentMessage, AgentToolDef } from '@genoffice/agent-core'
import { streamLocal, setLocalChatTransport, type LocalChatTransport } from '../src/local'
import { defaultAiSettings } from '../src/providers'

const base = defaultAiSettings().providers.local
const tool = (name: string): AgentToolDef => ({
  name,
  description: `Tool ${name}. It does something useful. Second sentence about ${name}.`.repeat(4),
  inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
})
const homeTools = [
  'ask_user',
  'search_remembered_documents',
  'open_remembered_document',
  'search_knowledge_base',
  'create_document',
  'append_to_document',
  'delete_file',
  'move_file',
].map(tool)
const system =
  "Today's date is 2026-12-10.\n\n## Knowledge base\nUse it.\n\n## File management\nCareful.Reply in Vietnamese. This is a home assistant: answer."
const messages: AgentMessage[] = [{ role: 'user', text: 'tìm file thanh toán tgcl62' }]
const cb = () => ({
  signal: new AbortController().signal,
  onDelta: vi.fn(),
  onToolCall: vi.fn(),
})
const done: HostEvent = { id: 't', type: 'done', stopReason: 'eogToken' }
const answer = (emit: (e: HostEvent) => void) => {
  emit({ id: 't', type: 'text', text: 'Đây là file.' })
  emit(done)
}

afterEach(() => setLocalChatTransport(undefined))

describe('local request shaping', () => {
  it('sends the Home chat a short tool set, a shorter prompt and the prefix marker', async () => {
    const transport = vi.fn<LocalChatTransport>(async (_c, _r, emit) => answer(emit))
    setLocalChatTransport(transport)
    await streamLocal(base, system, messages, homeTools, 64, cb())
    const request = transport.mock.calls[0]![1]
    expect(request.tools.map((t) => t.name)).toEqual([
      'search_remembered_documents',
      'open_remembered_document',
      'search_knowledge_base',
    ])
    expect(request.system).not.toContain('## File management')
    expect(request.system).toContain('Reply in Vietnamese')
    expect(request.prefix).toBe('default')
    expect(request.tools[0]!.description.length).toBeLessThan(homeTools[0]!.description.length)
  })

  it('marks only the default tool set as the prefix worth keeping warm', async () => {
    const transport = vi.fn<LocalChatTransport>(async (_c, _r, emit) => answer(emit))
    setLocalChatTransport(transport)
    await streamLocal(
      base,
      system,
      [{ role: 'user', text: 'soạn công văn gửi sở công thương' }],
      homeTools,
      64,
      cb(),
    )
    const request = transport.mock.calls[0]![1]
    expect(request.tools.map((t) => t.name)).toContain('create_document')
    expect(request.prefix).toBeUndefined()
  })

  it('shows the tool rounds as text when the loop asks for an answer without tools', async () => {
    const empty = 'no match. Retry with synonyms or the other language.'
    const round = (n: number): AgentMessage[] => [
      {
        role: 'assistant',
        text: '',
        toolCalls: [{ id: `c${n}`, name: 'search_knowledge_base', input: { query: `q${n}` } }],
      },
      { role: 'tool', results: [{ id: `c${n}`, name: 'search_knowledge_base', output: empty }] },
    ]
    const transport = vi.fn<LocalChatTransport>(async (_c, _r, emit) => answer(emit))
    setLocalChatTransport(transport)
    const note: AgentMessage = { role: 'user', text: 'Tool gathering has stopped. Answer now.' }
    await streamLocal(base, system, [...messages, ...round(1), ...round(2), note], [], 64, cb())
    const request = transport.mock.calls[0]![1]
    expect(request.tools).toEqual([])
    expect(request.prefix).toBeUndefined()
    expect(request.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(JSON.stringify(request.messages)).not.toContain('toolCalls')
    // the reminder stays the last thing the model reads
    expect(request.messages.at(-1)).toBe(note)
    // routed requests are not touched by the answer-only shaping
    await streamLocal(base, system, [...messages, ...round(1)], homeTools, 64, cb())
    expect(transport.mock.calls[1]![1].tools.length).toBeGreaterThan(0)
  })

  it('can be switched off: the request is exactly what the loop built', async () => {
    const transport = vi.fn<LocalChatTransport>(async (_c, _r, emit) => answer(emit))
    setLocalChatTransport(transport)
    await streamLocal(
      { ...base, local: { toolRouting: false } },
      system,
      messages,
      homeTools,
      64,
      cb(),
    )
    const request = transport.mock.calls[0]![1]
    expect(request.system).toBe(system)
    expect(request.messages).toBe(messages)
    expect(request.tools).toEqual(homeTools)
    expect(request.prefix).toBeUndefined()
  })

  it('leaves other agents alone (no routing, no prefix marker)', async () => {
    const docsTools = ['insertBlocks', 'deleteBlocks'].map(tool)
    const transport = vi.fn<LocalChatTransport>(async (_c, _r, emit) => answer(emit))
    setLocalChatTransport(transport)
    await streamLocal(base, 'Edit the doc.', messages, docsTools, 64, cb())
    const request = transport.mock.calls[0]![1]
    expect(request.tools).toEqual(docsTools)
    expect(request.prefix).toBeUndefined()
  })

  it('grants the full set once when the model asks for a tool the routing left out', async () => {
    const seen: string[][] = []
    const calls: unknown[] = []
    const transport = vi.fn<LocalChatTransport>(async (_c, request, emit) => {
      seen.push(request.tools.map((t) => t.name))
      if (seen.length === 1)
        throw new LocalLlmError('INVALID_TOOL', 'Tool is not granted: delete_file')
      emit({
        id: 't',
        type: 'toolcall',
        call: { id: 'c1', name: 'delete_file', input: { query: 'x' } },
      })
      emit({ id: 't', type: 'done', stopReason: 'functionCalls' })
    })
    setLocalChatTransport(transport)
    const callbacks = cb()
    callbacks.onToolCall.mockImplementation((call) => calls.push(call))
    await streamLocal(base, system, messages, homeTools, 64, callbacks)
    expect(transport).toHaveBeenCalledTimes(2)
    expect(seen[0]).toHaveLength(3)
    expect(seen[1]).toHaveLength(homeTools.length)
    expect(transport.mock.calls[1]![1].prefix).toBeUndefined()
    expect(calls).toHaveLength(1)
  })

  it('expands only once: a second invalid tool falls through to the plain-answer retry', async () => {
    const transport = vi.fn<LocalChatTransport>(async (_c, request, emit) => {
      if (request.tools.length > 0)
        throw new LocalLlmError('INVALID_TOOL', 'Tool is not granted: nope')
      answer(emit)
    })
    setLocalChatTransport(transport)
    const callbacks = cb()
    await streamLocal(base, system, messages, homeTools, 64, callbacks)
    expect(transport).toHaveBeenCalledTimes(3)
    expect(transport.mock.calls.map(([, request]) => request.tools.length)).toEqual([
      3,
      homeTools.length,
      0,
    ])
    expect(callbacks.onDelta).toHaveBeenCalledWith('Đây là file.')
  })
})
