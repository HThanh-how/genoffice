import { it, expect } from 'vitest'
import { NativeHost } from '../src/host/runtime'
import { DEFAULT_LOCAL_OPTIONS, type HostEvent } from '../src/protocol'

it.skipIf(!process.env.GENOFFICE_LFM_MODEL)(
  'loads and chats with the real pinned GGUF',
  async () => {
    const events: HostEvent[] = []
    const host = new NativeHost(
      (event) => events.push(event),
      () => {},
    )
    await host.receive({
      id: 'load',
      type: 'load',
      modelPath: process.env.GENOFFICE_LFM_MODEL!,
      options: { ...DEFAULT_LOCAL_OPTIONS, contextSize: 4096 },
    })
    expect(events.some((e) => e.type === 'error')).toBe(false)
    await host.receive({
      id: 'chat',
      type: 'chat',
      request: {
        system: 'Trả lời bằng tiếng Việt.',
        messages: [{ role: 'user', text: 'Xin chào!' }],
        tools: [],
        maxTokens: 64,
        thinking: false,
      },
    })
    expect(events.some((e) => e.type === 'text')).toBe(true)
    await host.receive({ id: 'unload', type: 'unload' })
  },
  120_000,
)

// Prompt-prefix reuse needs the real hybrid model: the evaluated state can only go back to a
// checkpoint, so these check the token counts the host reports, not a mock.
const tools = ['search_knowledge_base', 'open_remembered_document', 'read_knowledge_file'].map(
  (name) => ({
    name,
    description: `Tool ${name}. Use it to find, open or read the user's files by name or content.`,
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
  }),
)
const system =
  'Trả lời bằng tiếng Việt, ngắn gọn. Dùng công cụ khi người dùng hỏi về file của họ. '.repeat(12)

async function bootHost(events: HostEvent[]) {
  const host = new NativeHost(
    (event) => events.push(event),
    () => {},
  )
  await host.receive({
    id: 'load',
    type: 'load',
    modelPath: process.env.GENOFFICE_LFM_MODEL!,
    options: { ...DEFAULT_LOCAL_OPTIONS, contextSize: 4096 },
  })
  return host
}
const usageOf = (events: HostEvent[], id: string) =>
  events.find((e): e is Extract<HostEvent, { type: 'usage' }> => e.type === 'usage' && e.id === id)!
    .usage

it.skipIf(!process.env.GENOFFICE_LFM_MODEL)(
  'a prewarm evaluates the stable prefix once and the first question only pays for itself',
  async () => {
    const events: HostEvent[] = []
    const host = await bootHost(events)
    const request = { system, tools, maxTokens: 24, thinking: false }
    await host.receive({
      id: 'warm',
      type: 'chat',
      request: { ...request, messages: [], prewarm: true },
    })
    const warm = usageOf(events, 'warm')
    expect(events.find((e) => e.id === 'warm' && e.type === 'done')).toMatchObject({
      stopReason: 'prewarm',
    })
    expect(warm.outputTokens).toBe(0)
    expect(warm.evaluatedPromptTokens).toBeGreaterThan(200)
    // asking for the same prefix again costs nothing
    await host.receive({
      id: 'warm2',
      type: 'chat',
      request: { ...request, messages: [], prewarm: true },
    })
    expect(usageOf(events, 'warm2').evaluatedPromptTokens).toBe(0)
    await host.receive({
      id: 'q1',
      type: 'chat',
      request: { ...request, messages: [{ role: 'user', text: 'Xin chào!' }] },
    })
    const first = usageOf(events, 'q1')
    expect(first.evaluatedPromptTokens).toBeLessThan(
      first.inputTokens - warm.evaluatedPromptTokens * 0.9,
    )
    await host.receive({ id: 'unload', type: 'unload' })
  },
  240_000,
)

it.skipIf(!process.env.GENOFFICE_LFM_MODEL)(
  'a second conversation reuses the prefix the first one evaluated',
  async () => {
    const events: HostEvent[] = []
    const host = await bootHost(events)
    const request = { system, tools, maxTokens: 24, thinking: false }
    await host.receive({
      id: 'c1',
      type: 'chat',
      request: { ...request, messages: [{ role: 'user', text: 'Xin chào!' }] },
    })
    await host.receive({
      id: 'c2',
      type: 'chat',
      request: { ...request, messages: [{ role: 'user', text: 'Hôm nay trời thế nào?' }] },
    })
    const a = usageOf(events, 'c1')
    const b = usageOf(events, 'c2')
    // the very last prompt token is re-decoded to start generation, so allow a token of slack
    expect(a.evaluatedPromptTokens).toBeGreaterThanOrEqual(a.inputTokens - 2)
    expect(b.evaluatedPromptTokens).toBeLessThan(b.inputTokens / 2)
    await host.receive({ id: 'unload', type: 'unload' })
  },
  240_000,
)

it.skipIf(!process.env.GENOFFICE_LFM_MODEL)(
  'a prewarm can be cancelled and the next request still works',
  async () => {
    const events: HostEvent[] = []
    const host = await bootHost(events)
    const pending = host.receive({
      id: 'warm',
      type: 'chat',
      request: { system, tools, maxTokens: 1, messages: [], prewarm: true },
    })
    await host.receive({ id: 'abort', type: 'abort', requestId: 'warm' })
    await pending
    expect(events.some((e) => e.id === 'warm' && e.type === 'error' && e.code === 'ABORTED')).toBe(
      true,
    )
    await host.receive({
      id: 'q',
      type: 'chat',
      request: { system, tools, maxTokens: 24, messages: [{ role: 'user', text: 'Xin chào!' }] },
    })
    expect(events.some((e) => e.id === 'q' && e.type === 'text')).toBe(true)
    await host.receive({ id: 'unload', type: 'unload' })
  },
  240_000,
)
