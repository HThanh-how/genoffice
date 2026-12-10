import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AgentLoop,
  COMPLETED_VIA_TOOLS_TEXT,
  CONTEXT_SUPERSEDES_NOTE,
  LOCAL_LOOP_GUARDS,
  agentErrorText,
  setAgentErrorLanguage,
  type AgentMessage,
  type AgentSkill,
  type AgentStreamCallbacks,
  type AgentStreamRequest,
  type AgentToolCall,
  type AgentTransport,
  type LoopGuardLimits,
  type ToolExecution,
} from '../src'

afterEach(() => {
  setAgentErrorLanguage(undefined)
  vi.useRealTimers()
})

type Step = (cb: AgentStreamCallbacks) => void

/** One scripted step per model turn; records every request the loop sent. */
function scripted(steps: Step[], guards?: LoopGuardLimits) {
  const requests: AgentStreamRequest[] = []
  let turn = 0
  const transport: AgentTransport & { requests: AgentStreamRequest[]; cancels: number } = {
    requests,
    cancels: 0,
    stream(request, cb) {
      requests.push(structuredClone(request))
      const step = steps[turn++]
      if (step) queueMicrotask(() => step(cb))
      return {
        cancel: () => {
          transport.cancels++
          queueMicrotask(() => cb.onDone())
        },
      }
    },
    ...(guards ? { loopGuards: () => guards } : {}),
  }
  return transport
}

const call = (id: string, input: Record<string, unknown> = {}, name = 'search'): AgentToolCall => ({
  id,
  name,
  input,
})
const toolTurn =
  (...calls: AgentToolCall[]): Step =>
  (cb) => {
    for (const c of calls) cb.onToolCall(c)
    cb.onDone()
  }
const textTurn =
  (...parts: string[]): Step =>
  (cb) => {
    for (const p of parts) cb.onDelta(p)
    cb.onDone()
  }

function skill(execute: (c: AgentToolCall) => ToolExecution): AgentSkill {
  return {
    id: 'guards',
    systemPrompt: 'system',
    tools: [
      { name: 'search', description: 'search', inputSchema: { type: 'object' } },
      { name: 'edit', description: 'edit', inputSchema: { type: 'object' } },
      { name: 'do_it', description: 'do', inputSchema: { type: 'object' } },
    ],
    executeTool: execute,
  }
}

const settle = () => new Promise((r) => setTimeout(r, 5))

function harness(
  steps: Step[],
  execute: (c: AgentToolCall) => ToolExecution,
  options: {
    guards?: LoopGuardLimits
    transportGuards?: LoopGuardLimits
    language?: () => string
  } = {},
) {
  const transport = scripted(steps, options.transportGuards)
  const events = {
    onDone: vi.fn(),
    onError: vi.fn(),
    onText: vi.fn(),
    onToolExecuted: vi.fn(),
  }
  const loop = new AgentLoop({
    transport,
    skill: skill(execute),
    events,
    ...(options.guards ? { guards: options.guards } : {}),
    ...(options.language ? { language: options.language } : {}),
  })
  return { loop, transport, events }
}

const toolOutputs = (loop: AgentLoop): string[] =>
  loop.messages.flatMap((m: AgentMessage) =>
    m.role === 'tool' ? m.results.map((r) => r.output) : [],
  )
const toolCounts = (transport: { requests: AgentStreamRequest[] }): number[] =>
  transport.requests.map((r) => r.tools.length)

describe('forced text answer after tool loops', () => {
  it('turns tools off after N silent read-only rounds and asks for prose on the tail only', async () => {
    const h = harness(
      [
        toolTurn(call('1', { q: 'a' })),
        toolTurn(call('2', { q: 'b' })),
        toolTurn(call('3', { q: 'c' })),
        textTurn('Tìm thấy hai tệp.'),
      ],
      () => ({ output: `found ${Math.random()}`, summary: 's' }),
      { guards: { maxToolTurnsWithoutText: 3 } },
    )
    h.loop.run('tìm tệp')
    await settle()
    expect(toolCounts(h.transport)).toEqual([3, 3, 3, 0])
    const last = h.transport.requests[3]!
    expect(last.messages.at(-1)).toMatchObject({
      role: 'user',
      text: expect.stringContaining('Tool gathering has stopped'),
    })
    // the nudge rides on the tail of that one request: system prompt and earlier turns are unchanged
    expect(last.system).toBe(h.transport.requests[2]!.system)
    expect(
      h.loop.messages.some(
        (m) => m.role === 'user' && m.text.includes('Tool gathering has stopped'),
      ),
    ).toBe(false)
    expect(h.events.onDone).toHaveBeenCalledOnce()
    expect(h.events.onDone.mock.calls[0]![0].text).toBe('Tìm thấy hai tệp.')
    expect(h.events.onError).not.toHaveBeenCalled()
  })

  it.each([
    ['silent', textTurn()],
    ['asking for tools again', toolTurn(call('x', { q: 'zzz' }))],
  ])(
    'ends with a localized sentence, never an empty bubble, when the forced turn is %s',
    async (_label, final) => {
      const h = harness(
        [toolTurn(call('1', { q: 'a' })), toolTurn(call('2', { q: 'b' })), final],
        (c) => ({ output: `hits ${c.id}`, summary: 's' }),
        { guards: { maxToolTurnsWithoutText: 2 }, language: () => 'vi' },
      )
      h.loop.run('tìm tệp')
      await settle()
      expect(h.events.onError).not.toHaveBeenCalled()
      const text = h.events.onDone.mock.calls[0]![0].text as string
      expect(text).toBe(agentErrorText('noReply', 'vi'))
      expect(text).not.toBe(agentErrorText('noReply', 'en'))
      // the stored assistant turn carries no dangling tool calls
      expect(h.loop.messages.at(-1)).toEqual({ role: 'assistant', text })
      expect(h.loop.busy).toBe(false)
    },
  )

  it('says nothing usable was found when the last tool rounds failed or came back empty and the forced turn is silent', async () => {
    const h = harness(
      [toolTurn(call('1', { q: 'a' })), toolTurn(call('2', { q: 'b' })), textTurn()],
      () => ({ output: '[]', summary: 's' }),
      { transportGuards: LOCAL_LOOP_GUARDS, language: () => 'vi' },
    )
    h.loop.run('tìm')
    await settle()
    expect(h.events.onDone.mock.calls[0]![0].text).toBe(agentErrorText('noResults', 'vi'))
    expect(agentErrorText('noResults', 'vi')).not.toBe(agentErrorText('noReply', 'vi'))
  })

  it('does not count rounds that changed the document', async () => {
    const h = harness(
      [
        toolTurn(call('1', { n: 1 }, 'edit')),
        toolTurn(call('2', { n: 2 }, 'edit')),
        toolTurn(call('3', { n: 3 }, 'edit')),
        toolTurn(call('4', { n: 4 }, 'edit')),
        textTurn('done'),
      ],
      () => ({ output: 'ok', summary: 's', mutated: true }),
      { guards: { maxToolTurnsWithoutText: 2, maxUnproductiveToolTurns: 2 } },
    )
    h.loop.run('edit things')
    await settle()
    expect(toolCounts(h.transport)).toEqual([3, 3, 3, 3, 3])
    expect(h.events.onDone.mock.calls[0]![0].text).toBe('done')
  })

  it('does not count a streak of file operations as gathering', async () => {
    const h = harness(
      [
        toolTurn(call('1', { n: 1 }, 'do_it')),
        toolTurn(call('2', { n: 2 }, 'do_it')),
        toolTurn(call('3', { n: 3 }, 'do_it')),
        textTurn('Đã chuyển 3 tệp.'),
      ],
      (c) => ({ output: `moved ${c.id}`, summary: 's' }),
      { guards: { maxToolTurnsWithoutText: 2 } },
    )
    h.loop.run('chuyển 3 tệp')
    await settle()
    expect(toolCounts(h.transport)).toEqual([3, 3, 3, 3])
    expect(h.events.onDone.mock.calls[0]![0].text).toBe('Đã chuyển 3 tệp.')
  })

  it('is off for a provider that sets nothing: long tool runs behave as before', async () => {
    const steps: Step[] = [
      ...Array.from({ length: 6 }, (_, i) => toolTurn(call(String(i), { q: i }))),
      textTurn('final'),
    ]
    const h = harness(steps, () => ({ output: `r${Math.random()}`, summary: 's' }))
    h.loop.run('go')
    await settle()
    expect(h.transport.requests.every((r) => r.tools.length === 3)).toBe(true)
    expect(h.events.onDone.mock.calls[0]![0].text).toBe('final')
  })

  it('takes the transport limits (local model) and lets the loop option override them', async () => {
    const run = async (guards?: LoopGuardLimits) => {
      const h = harness(
        [
          toolTurn(call('1', { q: 1 })),
          toolTurn(call('2', { q: 2 })),
          toolTurn(call('3', { q: 3 })),
          textTurn('x'),
        ],
        (c) => ({ output: `data ${c.id}`, summary: 's' }),
        { transportGuards: LOCAL_LOOP_GUARDS, ...(guards ? { guards } : {}) },
      )
      h.loop.run('go')
      await settle()
      return toolCounts(h.transport)
    }
    expect(await run()).toEqual([3, 3, 3, 0])
    expect(await run({ maxToolTurnsWithoutText: 1 })).toEqual([3, 0])
  })
})

describe('tool results that carry nothing', () => {
  it('hands the model a structured not_found / error verdict and keeps the UI result untouched', async () => {
    const h = harness(
      [toolTurn(call('1', { q: 'doanh thu quý 3' })), textTurn('Không thấy tệp nào.')],
      () => ({ output: 'no match. Retry with synonyms or the other language.', summary: 'q → 0' }),
      { transportGuards: LOCAL_LOOP_GUARDS },
    )
    h.loop.run('tìm file doanh thu quý 3')
    await settle()
    const verdict = JSON.parse(toolOutputs(h.loop)[0]!) as Record<string, string>
    expect(verdict).toMatchObject({
      status: 'not_found',
      message: expect.stringContaining('no match'),
    })
    expect(verdict.instruction).toMatch(/Do not guess/)
    // the activity UI still receives the tool's own text
    expect(h.events.onToolExecuted.mock.calls[0]![0].execution.output).toContain('no match. Retry')

    const failing = harness(
      [toolTurn(call('1', { q: 'a' })), textTurn('Có lỗi.')],
      () => ({ output: 'knowledge base is empty', isError: true, summary: 'err' }),
      { transportGuards: LOCAL_LOOP_GUARDS },
    )
    failing.loop.run('tìm')
    await settle()
    expect(JSON.parse(toolOutputs(failing.loop)[0]!)).toMatchObject({ status: 'error' })
  })

  it('leaves tool output untouched for providers without the structured-result limit', async () => {
    const h = harness([toolTurn(call('1', { q: 'a' })), textTurn('ok')], () => ({
      output: '[]',
      summary: 's',
    }))
    h.loop.run('tìm')
    await settle()
    expect(toolOutputs(h.loop)).toEqual(['[]'])
  })

  it.each([
    ['empty hits list', JSON.stringify({ ok: true, hits: [] })],
    ['empty array', '[]'],
    ['no results', '(no results)'],
    ['blank', '   '],
  ])('forces the text answer after two consecutive empty rounds (%s)', async (_label, empty) => {
    const h = harness(
      [
        toolTurn(call('1', { q: 'a' })),
        toolTurn(call('2', { q: 'b' })),
        textTurn('Không tìm thấy.'),
      ],
      () => ({ output: empty, summary: 's' }),
      { transportGuards: LOCAL_LOOP_GUARDS },
    )
    h.loop.run('tìm')
    await settle()
    expect(toolCounts(h.transport)).toEqual([3, 3, 0])
    expect(h.events.onDone.mock.calls[0]![0].text).toBe('Không tìm thấy.')
  })

  it('13 empty rounds cannot happen: the third request already has no tools', async () => {
    const steps = Array.from({ length: 13 }, (_, i) => toolTurn(call(String(i), { q: i })))
    const h = harness(steps, () => ({ output: '[]', summary: 's' }), {
      transportGuards: LOCAL_LOOP_GUARDS,
    })
    h.loop.run('tìm')
    await settle()
    expect(toolCounts(h.transport)).toEqual([3, 3, 0])
    expect(h.events.onDone).toHaveBeenCalledOnce()
    expect(h.events.onDone.mock.calls[0]![0].text).not.toBe('')
  })

  it('a productive round resets the unproductive streak', async () => {
    let n = 0
    const h = harness(
      [
        toolTurn(call('1', { q: 1 })),
        toolTurn(call('2', { q: 2 })),
        toolTurn(call('3', { q: 3 })),
        textTurn('ok'),
      ],
      () => ({ output: n++ === 1 ? 'a real hit' : '[]', summary: 's' }),
      { guards: { maxUnproductiveToolTurns: 2 } },
    )
    h.loop.run('tìm')
    await settle()
    expect(toolCounts(h.transport)).toEqual([3, 3, 3, 3])
  })
})

describe('duplicate tool calls', () => {
  it('answers a repeated read-only call from the first result, does not run it, and forces prose', async () => {
    const execute = vi.fn(() => ({ output: 'result A', summary: 's' }))
    const h = harness(
      [
        toolTurn(call('1', { q: 'x', limit: 5 })),
        toolTurn(call('2', { limit: 5, q: 'x' })), // same arguments, other key order
        textTurn('Kết quả A.'),
      ],
      execute,
      { transportGuards: LOCAL_LOOP_GUARDS },
    )
    h.loop.run('tìm')
    await settle()
    expect(execute).toHaveBeenCalledTimes(1)
    const outputs = toolOutputs(h.loop)
    expect(JSON.parse(outputs[1]!)).toMatchObject({ status: 'duplicate', executed: false })
    expect(outputs[1]).toContain('result A')
    expect(toolCounts(h.transport)).toEqual([3, 3, 0])
    expect(h.events.onDone.mock.calls[0]![0].text).toBe('Kết quả A.')
  })

  it('a mutation clears the ledger: the same read after an edit runs again', async () => {
    const execute = vi.fn((c: AgentToolCall) =>
      c.name === 'edit'
        ? { output: 'edited', summary: 'e', mutated: true }
        : { output: 'doc state', summary: 's' },
    )
    const h = harness(
      [
        toolTurn(call('1', { q: 'x' })),
        toolTurn(call('2', { n: 1 }, 'edit')),
        toolTurn(call('3', { q: 'x' })),
        textTurn('done'),
      ],
      execute,
      { guards: { maxIdenticalToolCalls: 1 } },
    )
    h.loop.run('go')
    await settle()
    expect(execute).toHaveBeenCalledTimes(3)
    expect(h.events.onDone.mock.calls[0]![0].text).toBe('done')
  })

  it('only blocks lookups: a file operation in between lets the same lookup run again, and operations are never deduplicated', async () => {
    const execute = vi.fn((c: AgentToolCall) => ({
      output: `${c.name} ${Math.random()}`,
      summary: 's',
    }))
    const h = harness(
      [
        toolTurn(call('1', { path: '/a' }, 'search')),
        toolTurn(call('2', { path: '/a' }, 'do_it')),
        toolTurn(call('3', { path: '/a' }, 'search')),
        toolTurn(call('4', { path: '/a' }, 'do_it')),
        textTurn('end'),
      ],
      execute,
      { guards: { maxIdenticalToolCalls: 1 } },
    )
    h.loop.run('go')
    await settle()
    expect(execute).toHaveBeenCalledTimes(4)
  })

  it('stays off without limits (polling tools keep working)', async () => {
    const execute = vi.fn(() => ({ output: 'same', summary: 's' }))
    const h = harness(
      [toolTurn(call('1', { q: 'x' })), toolTurn(call('2', { q: 'x' })), textTurn('end')],
      execute,
    )
    h.loop.run('go')
    await settle()
    expect(execute).toHaveBeenCalledTimes(2)
  })
})

describe('runaway text', () => {
  it('stops at the character cap, keeps the partial text, and reports an error instead of a completed answer', async () => {
    const h = harness(
      [
        (cb) => {
          cb.onDelta('Bắt đầu câu trả lời. ')
          for (let i = 0; i < 40; i++) cb.onDelta(`đoạn ${i} `.repeat(20))
          cb.onDone()
        },
      ],
      () => ({ output: 'x', summary: 's' }),
      { guards: { maxTextChars: 1500 } },
    )
    h.loop.run('viết')
    await settle()
    expect(h.events.onDone).not.toHaveBeenCalled()
    expect(h.events.onError).toHaveBeenCalledWith(agentErrorText('generationLimit', 'en'))
    expect(h.transport.cancels).toBe(1)
    expect(h.loop.busy).toBe(false)
    const stored = h.loop.messages.at(-1) as { role: string; text: string }
    expect(stored.role).toBe('assistant')
    expect(stored.text.startsWith('Bắt đầu câu trả lời.')).toBe(true)
    expect(stored.text.length).toBeLessThanOrEqual(1500 + 200)
    expect(h.loop.messages[0]).toMatchObject({ role: 'user' })
  })

  it('cuts a repetition loop after about one copy', async () => {
    const sentence =
      'Tôi sẽ tìm kiếm tệp thanh toán trong thư mục của bạn và liệt kê tất cả kết quả tìm được ngay bây giờ. '
    const h = harness(
      [
        (cb) => {
          cb.onDelta('Xin chào. ')
          for (let i = 0; i < 12; i++) cb.onDelta(sentence)
          cb.onDone()
        },
      ],
      () => ({ output: 'x', summary: 's' }),
      { transportGuards: LOCAL_LOOP_GUARDS },
    )
    h.loop.run('tìm')
    await settle()
    expect(h.events.onDone).not.toHaveBeenCalled()
    expect(h.events.onError).toHaveBeenCalledOnce()
    const text = (h.loop.messages.at(-1) as { text: string }).text
    expect(text.startsWith('Xin chào.')).toBe(true)
    expect(text.length).toBeLessThan(sentence.length * 3)
    // what the UI last saw is the trimmed text, not the whole loop
    expect(h.events.onText.mock.calls.at(-1)![0]).toBe(text)
  })

  it('leaves ordinary long prose and ruled lines alone', async () => {
    const prose = Array.from(
      { length: 200 },
      (_, i) => `Câu số ${i} nói về chủ đề ${i * 7} theo cách khác.`,
    ).join(' ')
    const h = harness(
      [textTurn(prose, `\n${'-'.repeat(400)}`)],
      () => ({ output: 'x', summary: 's' }),
      { transportGuards: LOCAL_LOOP_GUARDS, guards: { maxTextChars: 100_000 } },
    )
    h.loop.run('viết')
    await settle()
    expect(h.events.onError).not.toHaveBeenCalled()
    expect(h.events.onDone).toHaveBeenCalledOnce()
  })

  it('reports the error in the UI language', async () => {
    const h = harness([textTurn('x'.repeat(5000))], () => ({ output: 'x', summary: 's' }), {
      guards: { maxTextChars: 100 },
      language: () => 'vi',
    })
    h.loop.run('viết')
    await settle()
    const message = h.events.onError.mock.calls[0]![0] as string
    expect(message).toBe(agentErrorText('generationLimit', 'vi'))
    expect(message).not.toBe(agentErrorText('generationLimit', 'en'))
  })
})

describe('internal notes are never an answer', () => {
  it('drops a note-only reply, retries once with a tail nudge, and shows the retry', async () => {
    const h = harness(
      [
        textTurn(
          '[Current state. It supersedes the context attached to earlier requests in this conversation]',
        ),
        textTurn('Đây là câu trả lời.'),
      ],
      () => ({ output: 'x', summary: 's' }),
    )
    h.loop.run('chào')
    await settle()
    expect(h.transport.requests).toHaveLength(2)
    expect(h.transport.requests[1]!.messages.at(-1)).toMatchObject({
      role: 'user',
      text: expect.stringContaining('Answer the latest user request directly'),
    })
    expect(h.events.onDone.mock.calls[0]![0].text).toBe('Đây là câu trả lời.')
    const shown = h.events.onText.mock.calls.map((c) => c[0] as string)
    expect(shown.every((t) => !t.includes('[Current state'))).toBe(true)
    expect(
      h.loop.messages.some((m) => m.role === 'user' && m.text.startsWith('Answer the latest')),
    ).toBe(false)
  })

  it('recognises the note split across deltas and strips it before real text', async () => {
    const h = harness(
      [
        textTurn(
          '[Cur',
          'rent state. It supersedes the con',
          'text of earlier requests]\n\nChào bạn!',
        ),
      ],
      () => ({ output: 'x', summary: 's' }),
    )
    h.loop.run('chào')
    await settle()
    expect(h.events.onDone.mock.calls[0]![0].text).toBe('Chào bạn!')
    expect(h.events.onText.mock.calls.every((c) => !(c[0] as string).startsWith('['))).toBe(true)
  })

  it.each([
    [CONTEXT_SUPERSEDES_NOTE],
    [COMPLETED_VIA_TOOLS_TEXT],
    [
      '[System] The tool-call turn limit for this request has been reached; no more tools may be called this turn.',
    ],
    ['[Summary of earlier conversation (auto-compacted)]'],
  ])('a reply that is only %s is dropped, with one retry and no loop', async (note) => {
    const h = harness([textTurn(note), textTurn(note)], () => ({ output: 'x', summary: 's' }))
    h.loop.run('chào')
    await settle()
    expect(h.transport.requests).toHaveLength(2)
    expect(h.events.onDone).toHaveBeenCalledOnce()
    expect(h.events.onDone.mock.calls[0]![0].text).toBe('')
    expect(h.events.onText.mock.calls.every((c) => (c[0] as string) === '')).toBe(true)
  })

  it.each(['A', 'T', '[', '(', 'Answer'])(
    'shows a one-token reply %j that looks like the start of a note',
    async (reply) => {
      const h = harness([textTurn(reply)], () => ({ output: 'x', summary: 's' }))
      h.loop.run('chọn đáp án')
      await settle()
      expect(h.events.onDone.mock.calls[0]![0].text).toBe(reply)
      expect(h.transport.requests).toHaveLength(1)
      expect(h.events.onText.mock.calls.at(-1)![0]).toBe(reply)
    },
  )

  it('a forced text turn that writes a tool call as prose ends with the localized no-answer sentence', async () => {
    const h = harness(
      [
        toolTurn(call('1', { q: 'a' })),
        toolTurn(call('2', { q: 'b' })),
        textTurn('<tool_call>\n<function=search>\n{"q":"c"}\n</function>\n</tool_call>'),
      ],
      (c) => ({ output: `hit ${c.id}`, summary: 's' }),
      { guards: { maxToolTurnsWithoutText: 2 }, language: () => 'vi' },
    )
    h.loop.run('tìm')
    await settle()
    expect(h.events.onDone.mock.calls[0]![0].text).toBe(agentErrorText('noReply', 'vi'))
    expect(h.events.onText.mock.calls.every((c) => !(c[0] as string).includes('<tool_call>'))).toBe(
      true,
    )
  })

  it('keeps normal text that merely starts with a bracket', async () => {
    const h = harness([textTurn('[1] Báo cáo quý 3 nằm ở thư mục Tài chính.')], () => ({
      output: 'x',
      summary: 's',
    }))
    h.loop.run('chào')
    await settle()
    expect(h.events.onDone.mock.calls[0]![0].text).toBe(
      '[1] Báo cáo quý 3 nằm ở thư mục Tài chính.',
    )
    expect(h.transport.requests).toHaveLength(1)
  })
})

describe('loop error texts', () => {
  it('follow the language hook, falling back to English', async () => {
    setAgentErrorLanguage(() => 'de')
    const h = harness(
      Array.from({ length: 10 }, () => toolTurn(call('1', {}, 'not_granted'))),
      () => ({ output: 'x', summary: 's' }),
    )
    h.loop.run('go')
    await settle()
    expect(h.events.onError).toHaveBeenCalledOnce()
    expect(h.events.onError.mock.calls[0]![0]).toBe(agentErrorText('inputUnusable', 'de', { n: 3 }))
    expect(agentErrorText('inputUnusable', 'de', { n: 3 })).not.toBe(
      agentErrorText('inputUnusable', 'en', { n: 3 }),
    )
    expect(agentErrorText('inputUnusable', 'xx', { n: 3 })).toBe(
      agentErrorText('inputUnusable', 'en', { n: 3 }),
    )
  })
})

describe('summary cancel does not overlap the main request', () => {
  /** transport whose cancel is acknowledged after `ackAfterMs`, like a native host stopping a decode */
  function slowCancelTransport(ackAfterMs: number | null) {
    const calls: Array<{
      request: AgentStreamRequest
      cb: AgentStreamCallbacks
      cancelled: boolean
      finished: boolean
    }> = []
    const transport: AgentTransport = {
      stream(request, cb) {
        const entry = { request, cb, cancelled: false, finished: false }
        calls.push(entry)
        return {
          cancel: () => {
            entry.cancelled = true
            if (ackAfterMs !== null)
              setTimeout(() => {
                entry.finished = true
                cb.onDone()
              }, ackAfterMs)
          },
        }
      },
    }
    return { transport, calls }
  }

  async function startSummary(ackAfterMs: number | null) {
    const { transport, calls } = slowCancelTransport(ackAfterMs)
    const loop = new AgentLoop({
      transport,
      skill: skill(() => ({ output: 'x', summary: 's' })),
      compaction: { maxBytes: 400, keepRecentBytes: 100 },
    })
    const answer = async (index: number, text: string) => {
      calls[index]!.cb.onDelta(text)
      calls[index]!.cb.onDone()
      calls[index]!.finished = true
      await vi.advanceTimersByTimeAsync(0)
    }
    loop.run('first question')
    await vi.advanceTimersByTimeAsync(0)
    await answer(0, 'long answer '.repeat(60))
    loop.run('second question')
    await vi.advanceTimersByTimeAsync(0)
    await answer(1, 'second answer')
    loop.run('third question') // over budget: the summary request goes first
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toHaveLength(3)
    expect(calls[2]!.request.tools).toEqual([])
    return { loop, calls }
  }

  it('waits for the transport to confirm the cancelled summary before the main request starts', async () => {
    vi.useFakeTimers()
    const { calls } = await startSummary(800)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(calls[2]!.cancelled).toBe(true)
    expect(calls).toHaveLength(3) // the host is still stopping: no main request yet
    await vi.advanceTimersByTimeAsync(790)
    expect(calls).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(20)
    expect(calls).toHaveLength(4)
    expect(calls[2]!.finished).toBe(true)
    expect(calls[3]!.request.tools.length).toBe(3)
  })

  it('does not wait forever for a transport that never confirms', async () => {
    vi.useFakeTimers()
    const { calls } = await startSummary(null)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(calls).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(calls).toHaveLength(4)
  })

  it('a summary that finishes in time is used without any wait', async () => {
    vi.useFakeTimers()
    const { calls } = await startSummary(0)
    calls[2]!.cb.onDelta('- summary bullet')
    calls[2]!.cb.onDone()
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toHaveLength(4)
    expect(calls[3]!.request.messages[0]).toMatchObject({
      text: expect.stringContaining('Summary of earlier conversation'),
    })
  })
})
