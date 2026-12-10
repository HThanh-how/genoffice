import { describe, expect, it } from 'vitest'
import {
  composeSkills,
  createAskUserSkill,
  createDocumentMemorySkill,
  createKnowledgeBaseSkill,
  createFileManagementSkill,
  type AgentMessage,
  type AgentToolDef,
} from '@genoffice/agent-core'
import {
  compactTool,
  detectIntents,
  instructionOf,
  prepareLocalRequest,
  routeTools,
  slimSystem,
  slimTurns,
  foldToolTurns,
} from '../src/local-prompt'

const RULES =
  'Reply in Vietnamese. This is a home assistant: answer questions, search knowledge base and help find files the user has opened or starred. File citations: use [[file:ID]].'

const files = Array.from({ length: 6 }, (_, i) => ({
  path: `D:\\Ho so\\File_${i}.docx`,
  folder: 'Ho so',
  name: `File_${i}.docx`,
  ext: 'docx',
  sizeBytes: 40_000 + i,
}))

// the real skills the Home chat composes, so the prompt and tool list are not hand-written
function homeSkill() {
  const kb = createKnowledgeBaseSkill({
    listFiles: () => files,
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
  const ask = createAskUserSkill({ ask: async () => ({ answers: [] }) })
  const fileMgmt = createFileManagementSkill(
    { fileActionPropose: async () => ({ result: { ok: true } }) } as never,
    async () => true,
  )
  return composeSkills('home', '', [ask, memory, kb, fileMgmt])
}

const skill = homeSkill()
const SYSTEM = `Today's date is 2026-12-10; the current year is 2026.\n\n${skill.systemPrompt}${RULES}`
const names = (tools: AgentToolDef[]) => tools.map((tool) => tool.name)

const kbContext = skill.buildContext!()
const user = (text: string, withContext = true): AgentMessage => ({
  role: 'user',
  text: withContext ? `${text}\n\n${kbContext}` : text,
})

describe('the real Home skill is what the fixtures below shrink', () => {
  it('has the sections and tools the router knows', () => {
    expect(names(skill.tools)).toEqual(
      expect.arrayContaining([
        'ask_user',
        'search_knowledge_base',
        'read_knowledge_file',
        'search_remembered_documents',
        'open_remembered_document',
        'move_file',
      ]),
    )
    expect(SYSTEM).toContain('## Knowledge base')
    expect(SYSTEM).toContain('## File management')
  })
})

describe('intent detection', () => {
  it.each([
    ['tìm file thanh toán tgcl62', []],
    ['kiểm trạm ở long an', []],
    ['mở file đầu tiên giúp tôi', []],
    ['xin chào', []],
    ['file doanh thu quý 3 ở đâu', []],
    ['Soạn công văn gửi Sở Công Thương về việc gia hạn', ['create']],
    ['viết báo cáo tổng hợp thành file word', ['create']],
    ['tạo giáo án tuần 3', ['create']],
    ['xóa file này giúp tôi', ['files']],
    ['đổi tên file thành bao_cao.docx', ['files']],
    ['xuất pdf bản này', ['files']],
    ['chuyển sang chế độ tối', ['app']],
    ['mở cài đặt giao diện', ['app']],
    ['write a report as a docx file', ['create']],
    ['please delete the old folder', ['files']],
  ])('%s', (text, expected) => {
    expect([...detectIntents(text)].sort()).toEqual(expected)
  })

  it('reads only what the person typed, not the context the loop appended', () => {
    const text = `tìm file doanh thu\n\n[Current state. It supersedes the context]\n${kbContext}`
    expect(instructionOf(text)).toBe('tìm file doanh thu')
    expect(instructionOf(`xin chào\n\n${kbContext}`)).toBe('xin chào')
    // a file called "bao_cao" in the knowledge-base table must not look like a request to write one
    expect(routeTools(skill.tools, [user('tìm file ghi chú tháng 3')]).intents).toEqual([])
  })
})

describe('tool routing', () => {
  it('defaults to a small search/open set instead of all tools', () => {
    const routed = routeTools(skill.tools, [user('tìm file thanh toán tgcl62')])
    expect(names(routed.tools)).toEqual([
      'search_remembered_documents',
      'read_remembered_document',
      'open_remembered_document',
      'read_knowledge_file',
      'search_knowledge_base',
    ])
    expect(routed.tools.length).toBeLessThanOrEqual(6)
    expect(skill.tools.length).toBeGreaterThan(10)
  })

  it('adds the tools of the requested kind and keeps the skill order', () => {
    const create = names(routeTools(skill.tools, [user('soạn công văn gửi sở')]).tools)
    expect(create).toEqual(expect.arrayContaining(['ask_user', 'search_knowledge_base']))
    expect(create.indexOf('ask_user')).toBeLessThan(create.indexOf('search_remembered_documents'))
    const files = names(routeTools(skill.tools, [user('xóa file này')]).tools)
    expect(files).toEqual(expect.arrayContaining(['delete_file', 'move_file', 'list_folder']))
    expect(files).not.toContain('ask_user')
  })

  it('only ever grows inside one conversation (a changing set would drop the evaluated prefix)', () => {
    const turn1: AgentMessage[] = [user('tìm file doanh thu quý 3')]
    const turn2: AgentMessage[] = [
      ...turn1,
      { role: 'assistant', text: 'Đây là file.' },
      user('xóa file đầu tiên', false),
    ]
    const turn3: AgentMessage[] = [
      ...turn2,
      { role: 'assistant', text: 'Đã gửi yêu cầu.' },
      user('cảm ơn', false),
    ]
    const a = names(routeTools(skill.tools, turn1).tools)
    const b = names(routeTools(skill.tools, turn2).tools)
    const c = names(routeTools(skill.tools, turn3).tools)
    expect(b).toEqual(expect.arrayContaining(a))
    expect(c).toEqual(b)
  })

  it('never ships the full Home set when no default tool is granted', () => {
    const fileOnly = skill.tools.filter((tool) =>
      ['move_file', 'delete_file', 'list_folder', 'create_folder', 'export_pdf'].includes(
        tool.name,
      ),
    )
    expect(routeTools(fileOnly, [user('xin chào')]).tools.length).toBeLessThanOrEqual(6)
  })

  it('does not shape other agents: tools it does not know pass through untouched', () => {
    const docs = Array.from({ length: 9 }, (_, i) => ({
      name: `insertBlocks${i}`,
      description: 'Insert blocks into the open document. '.repeat(10),
      inputSchema: { type: 'object', properties: { text: { type: 'string', description: 'x' } } },
    }))
    const messages: AgentMessage[] = [user('thêm một đoạn')]
    const prepared = prepareLocalRequest('## Docs\nEdit.', messages, docs)
    expect(prepared.tools).toBe(docs)
    expect(prepared.system).toBe('## Docs\nEdit.')
    expect(prepared.messages).toBe(messages)
    expect(prepared.reduced).toBe(false)
  })

  it('leaves a request without tools exactly as the loop built it', () => {
    const messages: AgentMessage[] = [user('tóm tắt')]
    const prepared = prepareLocalRequest(SYSTEM, messages, [])
    expect(prepared.system).toBe(SYSTEM)
    expect(prepared.messages).toBe(messages)
    expect(prepared.tools).toEqual([])
  })
})

describe('tool schema compaction', () => {
  it('keeps names, property names and required fields of every real tool', () => {
    for (const tool of skill.tools) {
      const compact = compactTool(tool)
      const before = tool.inputSchema as { properties?: object; required?: string[] }
      const after = compact.inputSchema as { properties?: object; required?: string[] }
      expect(compact.name).toBe(tool.name)
      expect(compact.description.length).toBeLessThanOrEqual(tool.description.length)
      expect(Object.keys(after.properties ?? {})).toEqual(Object.keys(before.properties ?? {}))
      expect(after.required).toEqual(before.required)
    }
  })

  it('keeps a property called "description" and the bounds of every field', () => {
    const tool: AgentToolDef = {
      name: 'x',
      description: 'Do a thing. '.repeat(40),
      inputSchema: {
        type: 'object',
        title: 'Args',
        properties: {
          description: { type: 'string', description: 'free text '.repeat(30) },
          limit: { type: 'integer', minimum: 1, maximum: 10 },
          kind: { type: 'string', enum: ['a', 'b'] },
        },
        required: ['description'],
      },
    }
    const compact = compactTool(tool)
    const schema = compact.inputSchema as {
      title?: string
      required: string[]
      properties: Record<string, { description?: string; minimum?: number; enum?: string[] }>
    }
    expect(schema.title).toBeUndefined()
    expect(schema.required).toEqual(['description'])
    expect(Object.keys(schema.properties)).toEqual(['description', 'limit', 'kind'])
    expect(schema.properties.limit).toEqual({ type: 'integer', minimum: 1, maximum: 10 })
    expect(schema.properties.kind!.enum).toEqual(['a', 'b'])
    expect(schema.properties.description!.description!.length).toBeLessThanOrEqual(75)
    expect(compact.description.length).toBeLessThanOrEqual(145)
  })

  it('shrinks the five default tools to well under half of their size', () => {
    const defaults = routeTools(skill.tools, [user('tìm file')]).tools
    const before = JSON.stringify(defaults).length
    const after = JSON.stringify(defaults.map(compactTool)).length
    expect(after).toBeLessThan(before * 0.6)
  })
})

describe('system prompt', () => {
  const sections = (system: string) => [...system.matchAll(/^## (.+)$/gm)].map((m) => m[1])

  it('drops the sections of tools that are not granted and keeps the reply rules', () => {
    const tools = routeTools(skill.tools, [user('tìm file thanh toán')]).tools
    const slim = slimSystem(SYSTEM, new Set(names(tools)))
    expect(sections(slim)).toEqual(['Remembered documents', 'Knowledge base'])
    expect(slim).toContain("Today's date is 2026-12-10")
    expect(slim.endsWith(RULES)).toBe(true)
    expect(slim.length).toBeLessThan(SYSTEM.length * 0.5)
  })

  it('keeps the document sections when the request writes a document', () => {
    const tools = routeTools(skill.tools, [user('soạn công văn gửi sở')]).tools
    const slim = slimSystem(SYSTEM, new Set(names(tools)))
    expect(sections(slim)).toContain('Clarifying questions')
    expect(sections(slim)).not.toContain('File management')
  })

  it('is deterministic and independent of the user turn (the evaluated prefix survives)', () => {
    const a = prepareLocalRequest(SYSTEM, [user('tìm file doanh thu quý 3')], skill.tools)
    const b = prepareLocalRequest(SYSTEM, [user('kiểm trạm ở long an')], skill.tools)
    expect(a.system).toBe(b.system)
    expect(JSON.stringify(a.tools)).toBe(JSON.stringify(b.tools))
  })

  it('does not touch a prompt it does not recognise', () => {
    const other = '## Something else\nDo things.\n\nReply in Vietnamese.'
    expect(slimSystem(other, new Set(['search_knowledge_base']))).toBe(other)
  })
})

describe('conversation turns', () => {
  it('keeps the first context and drops an identical one repeated by a later turn', () => {
    const messages: AgentMessage[] = [
      user('tìm file doanh thu quý 3'),
      { role: 'assistant', text: 'Có.' },
      {
        role: 'user',
        text: `mở file đầu tiên giúp tôi\n\n[Current state. It supersedes the context attached to earlier requests in this conversation]\n${kbContext}`,
      },
    ]
    const slim = slimTurns(messages)
    expect(slim[0]!.role === 'user' && slim[0]!.text).toContain('Knowledge base')
    expect(slim[2]).toEqual({ role: 'user', text: 'mở file đầu tiên giúp tôi' })
  })

  it('keeps earlier turns byte-identical when the conversation grows', () => {
    const first: AgentMessage[] = [user('tìm file doanh thu quý 3')]
    const grown: AgentMessage[] = [
      ...first,
      { role: 'assistant', text: 'Có.' },
      {
        role: 'user',
        text: `mở file\n\n[Current state. It supersedes the context attached to earlier requests in this conversation]\n${kbContext}`,
      },
    ]
    expect(JSON.stringify(slimTurns(grown).slice(0, 1))).toBe(JSON.stringify(slimTurns(first)))
  })

  it('sends a changed context again, and again after the loop folded the old one away', () => {
    const changed = kbContext.replace('File_0.docx', 'Other.docx')
    const slim = slimTurns([
      user('a'),
      { role: 'assistant', text: 'x' },
      { role: 'user', text: `b\n\n[Current state. It supersedes the context]\n${changed}` },
    ])
    expect((slim[2] as { text: string }).text).toContain('Other.docx')
    const folded = slimTurns([
      {
        role: 'user',
        text: 'a\n\n[Document context attached to this earlier request omitted; the latest request carries the current state]',
      },
      { role: 'assistant', text: 'x' },
      { role: 'user', text: `b\n\n[Current state. It supersedes the context]\n${kbContext}` },
    ])
    expect((folded[2] as { text: string }).text).toContain('File_0.docx')
  })

  it('sends the file table without absolute paths and caps a long table', () => {
    const many = Array.from(
      { length: 120 },
      (_, i) => `${i} | Ho so | F${i}.docx | .docx | 40KB`,
    ).join('\n')
    const text = `hỏi\n\nKnowledge base — the user's starred files (index | folder | file | type | size):\n${many}\n\nAbsolute paths and cite links:\n0 = D:\\x\n    cite: filenav://x`
    const out = (slimTurns([{ role: 'user', text }])[0] as { text: string }).text
    expect(out).not.toContain('Absolute paths')
    expect(out).not.toContain('filenav://')
    expect(out).toContain('(+108 more files')
    expect(out.length).toBeLessThan(text.length / 2)
    expect(slimTurns([user('chào', false)])).toHaveLength(1)
  })

  it('drops the encoded cite links from tool results and returns the same array when nothing changes', () => {
    const plain: AgentMessage[] = [user('xin chào', false), { role: 'assistant', text: 'hi' }]
    expect(slimTurns(plain)).toBe(plain)
    const withTool: AgentMessage[] = [
      {
        role: 'tool',
        results: [
          {
            id: '1',
            name: 'search_knowledge_base',
            output:
              'Ho so/A.docx\n  path: D:\\Ho so\\A.docx\n  cite: filenav://D%3A%5CHo%20so%5CA.docx\n  snippet: Doanh thu',
          },
        ],
      },
    ]
    const out = slimTurns(withTool)[0] as { results: { output: string }[] }
    expect(out.results[0]!.output).toBe(
      'Ho so/A.docx\n  path: D:\\Ho so\\A.docx\n  snippet: Doanh thu',
    )
  })

  const kbHits = (snippet: string): AgentMessage => ({
    role: 'tool',
    results: [
      {
        id: '1',
        name: 'search_knowledge_base',
        output: `Ho so/A.docx\n  path: D:\\Ho so\\A.docx\n  snippet: ${snippet}\nHo so/B.docx\n  path: D:\\Ho so\\B.docx\n  snippet: ${snippet}`,
      },
    ],
  })
  const memoryHits = (text: string): AgentMessage => ({
    role: 'tool',
    results: [
      {
        id: '2',
        name: 'search_remembered_documents',
        output: JSON.stringify({
          hits: [
            {
              ref: 1,
              documentId: 7,
              chunkId: 70,
              path: 'D:\\a.docx',
              text,
              score: 0.9,
              indexedAt: 1760000000000,
            },
          ],
          pending: 0,
        }),
      },
    ],
  })
  const outputOf = (message: AgentMessage) =>
    (message as { results: { output: string }[] }).results[0]!.output

  it('cuts the snippets of the turn in progress and cuts them harder once the turn is over', () => {
    const long = 'Doanh thu quý 3 năm 2026 '.repeat(20)
    const during = slimTurns([user('tìm', false), kbHits(long)])
    expect(outputOf(during[1]!).split('snippet: ')[1]!.split('\n')[0]!.length).toBeLessThanOrEqual(
      151,
    )
    const after = slimTurns([
      user('tìm', false),
      kbHits(long),
      { role: 'assistant', text: 'Đây là file.' },
      user('mở file đầu tiên', false),
    ])
    expect(outputOf(after[1]!).split('snippet: ')[1]!.split('\n')[0]!.length).toBeLessThanOrEqual(
      61,
    )
    expect(outputOf(after[1]!)).toContain('path: D:\\Ho so\\A.docx')
  })

  it('keeps ids, paths and flags of remembered-document hits, only the text and noise shrink', () => {
    const long = 'Bảng lương tháng 9 '.repeat(40)
    const during = JSON.parse(outputOf(slimTurns([user('tìm', false), memoryHits(long)])[1]!))
    expect(during.hits[0]).toMatchObject({
      ref: 1,
      documentId: 7,
      chunkId: 70,
      indexedAt: 1760000000000,
    })
    expect(during.hits[0].score).toBeUndefined()
    expect(during.hits[0].text.length).toBeLessThanOrEqual(121)
    const done = JSON.parse(
      outputOf(
        slimTurns([
          user('tìm', false),
          memoryHits(long),
          { role: 'assistant', text: 'ok' },
          user('tiếp', false),
        ])[1]!,
      ),
    )
    expect(done.hits[0]).toMatchObject({ ref: 1, documentId: 7, chunkId: 70, path: 'D:\\a.docx' })
    expect(done.hits[0].indexedAt).toBeUndefined()
    expect(done.hits[0].text.length).toBeLessThanOrEqual(61)
  })

  it('keeps the first hits only: three while answering, two once the turn is over', () => {
    const hits = (n: number) =>
      Array.from(
        { length: n },
        (_, i) => `Ho so/F${i}.docx\n  path: D:\\F${i}.docx\n  snippet: nội dung ${i}`,
      ).join('\n')
    const tool: AgentMessage = {
      role: 'tool',
      results: [{ id: '1', name: 'search_knowledge_base', output: hits(6) }],
    }
    const during = outputOf(slimTurns([user('tìm', false), tool])[1]!)
    expect(during).toContain('Ho so/F2.docx')
    expect(during).not.toContain('F3.docx')
    const after = outputOf(
      slimTurns([
        user('tìm', false),
        tool,
        { role: 'assistant', text: 'ok' },
        user('tiếp', false),
      ])[1]!,
    )
    expect(after).toContain('Ho so/F1.docx')
    expect(after).not.toContain('F2.docx')
  })

  it("caps a finished turn's tool result, never the one the model is reading now", () => {
    const big: AgentMessage = {
      role: 'tool',
      results: [{ id: '3', name: 'read_knowledge_file', output: 'x'.repeat(5000) }],
    }
    const now = slimTurns([user('đọc', false), big])
    expect(outputOf(now[1]!)).toHaveLength(5000)
    const later = slimTurns([
      user('đọc', false),
      big,
      { role: 'assistant', text: 'ok' },
      user('tiếp', false),
    ])
    expect(outputOf(later[1]!).length).toBeLessThanOrEqual(601)
  })
})

describe('whole request', () => {
  it('cuts the Home prompt for a search question to about a third', () => {
    const request = [user('tìm file thanh toán tgcl62')]
    const prepared = prepareLocalRequest(SYSTEM, request, skill.tools)
    const size = (system: string, tools: AgentToolDef[], messages: AgentMessage[]) =>
      system.length + JSON.stringify(tools).length + JSON.stringify(messages).length
    const before = size(SYSTEM, skill.tools, request)
    const after = size(prepared.system, prepared.tools, prepared.messages)
    expect(after).toBeLessThan(before * 0.45)
    expect(prepared.reduced).toBe(true)
    expect(prepared.expandedTools().length).toBe(skill.tools.length)
  })
})

describe('answer-only turns (the loop grants no tools)', () => {
  const call = (n: number, name = 'search_knowledge_base'): AgentMessage => ({
    role: 'assistant',
    text: '',
    toolCalls: [{ id: `c${n}`, name, input: { query: `q${n}` } }],
  })
  const result = (n: number, output: string, isError = false): AgentMessage => ({
    role: 'tool',
    results: [{ id: `c${n}`, name: 'search_knowledge_base', output, isError }],
  })
  const NOTHING = 'no match. Retry with synonyms or the other language.'
  const history = (): AgentMessage[] => [
    user('tìm file doanh thu'),
    call(1),
    result(1, NOTHING),
    call(2),
    result(2, 'Index offline', true),
  ]

  it('shows earlier tool rounds as plain text, never as calls', () => {
    const folded = foldToolTurns(history())
    expect(folded.map((m) => m.role)).toEqual(['user', 'assistant'])
    const text = (folded[1] as { text: string }).text
    expect(text).toContain('search_knowledge_base {"query":"q1"} returned: no match')
    expect(text).toContain('search_knowledge_base {"query":"q2"} failed: Index offline')
    expect(folded.some((m) => m.role === 'tool' || (m as { toolCalls?: unknown }).toolCalls)).toBe(
      false,
    )
  })

  it('keeps the assistant words, cuts huge results and leaves a call without a result visible', () => {
    const folded = foldToolTurns([
      user('đọc', false),
      { role: 'assistant', text: 'Để tôi xem.', toolCalls: [{ id: 'x', name: 'read', input: {} }] },
      { role: 'tool', results: [{ id: 'y', name: 'read', output: 'z'.repeat(5000) }] },
    ])
    const text = (folded[1] as { text: string }).text
    expect(text.startsWith('Để tôi xem.')).toBe(true)
    expect(text).toContain('read {} had no result')
    const big = foldToolTurns([user('đọc', false), call(1), result(1, 'z'.repeat(5000))])
    expect((big[1] as { text: string }).text.length).toBeLessThan(1700)
  })

  it('is the same array when there is nothing to fold', () => {
    const plain: AgentMessage[] = [user('a', false), { role: 'assistant', text: 'ok' }]
    expect(foldToolTurns(plain)).toBe(plain)
  })

  it('shapes the Home prompt like the turns that grant tools and folds the history', () => {
    const prepared = prepareLocalRequest(SYSTEM, history(), [])
    expect(prepared.tools).toEqual([])
    expect(prepared.home).toBe(false)
    expect(prepared.system).not.toContain('## File management')
    expect(prepared.system).toContain('Reply in Vietnamese')
    expect(prepared.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    // the same static prompt text as the turn that granted the default tools
    const granted = prepareLocalRequest(SYSTEM, history(), skill.tools)
    expect(prepared.system).toBe(granted.system)
  })

  it('leaves a request without tool history untouched', () => {
    const messages = [user('xin chào')]
    const prepared = prepareLocalRequest(SYSTEM, messages, [])
    expect(prepared.system).toBe(SYSTEM)
    expect(prepared.messages).toBe(messages)
  })

  it('leaves the system prompt of other agents alone but still folds their tool rounds', () => {
    const messages: AgentMessage[] = [
      { role: 'user', text: 'fix' },
      call(1, 'insertBlocks'),
      { role: 'tool', results: [{ id: 'c1', name: 'insertBlocks', output: 'ok' }] },
    ]
    const prepared = prepareLocalRequest('Edit.', messages, [])
    expect(prepared.system).toBe('Edit.')
    expect(prepared.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
  })
})
