import { describe, expect, it } from 'vitest'
import { findRepeatedPassage, stripInternalNotes } from '../src/output-guards'
import { COMPLETED_VIA_TOOLS_TEXT, CONTEXT_OMITTED_NOTE, CONTEXT_SUPERSEDES_NOTE } from '../src'

describe('findRepeatedPassage', () => {
  const sentence =
    'Báo cáo doanh thu quý ba nằm trong thư mục Tài chính, tệp tên doanh_thu_q3.xlsx, cập nhật hôm qua. '
  it('finds adjacent copies and returns the end of the first one', () => {
    const text = `Mở đầu. ${sentence.repeat(5)}`
    const at = findRepeatedPassage(text, 3)
    expect(at).toBeGreaterThan(0)
    expect(at).toBeLessThan(text.length / 2)
  })
  it('finds a loop whose unit is shorter than the probe window', () => {
    expect(findRepeatedPassage('abc def ghi jkl. '.repeat(40), 3)).toBeGreaterThan(0)
  })
  it('ignores varied prose, short text, ruled lines and a disabled limit', () => {
    const prose = Array.from(
      { length: 80 },
      (_, i) => `Mục ${i}: nội dung riêng số ${i * 13}.`,
    ).join(' ')
    expect(findRepeatedPassage(prose, 3)).toBe(-1)
    expect(findRepeatedPassage(sentence, 3)).toBe(-1)
    expect(findRepeatedPassage('-'.repeat(2000), 3)).toBe(-1)
    expect(findRepeatedPassage('=.'.repeat(500), 3)).toBe(-1)
    expect(findRepeatedPassage(sentence.repeat(10), Infinity)).toBe(-1)
  })
  it('only looks at the recent tail, so cost stays bounded on huge text', () => {
    const huge = 'x'.repeat(5_000_000) + sentence.repeat(6)
    const started = performance.now()
    expect(findRepeatedPassage(huge, 3)).toBeGreaterThan(0)
    expect(performance.now() - started).toBeLessThan(200)
  })
})

describe('stripInternalNotes', () => {
  it('removes the notes the loop writes, alone or before real text', () => {
    expect(stripInternalNotes(CONTEXT_SUPERSEDES_NOTE)).toBe('')
    expect(stripInternalNotes(CONTEXT_OMITTED_NOTE)).toBe('')
    expect(stripInternalNotes(`${CONTEXT_SUPERSEDES_NOTE}\nXin chào`)).toBe('Xin chào')
    expect(stripInternalNotes(`${COMPLETED_VIA_TOOLS_TEXT} Xong rồi.`)).toBe('Xong rồi.')
    expect(
      stripInternalNotes(
        '[Current state: no previous tool results; need to look it up.]\n\nXin lỗi, tôi chưa rõ.',
      ),
    ).toBe('Xin lỗi, tôi chưa rõ.')
    expect(
      stripInternalNotes(
        '<tool_call>\n<function=search_knowledge_base>\n{}\n</function></tool_call>',
        true,
      ),
    ).toBe('')
    expect(stripInternalNotes('[ERROR: Agent failed: something]\n\nLời giải thích')).toBe(
      'Lời giải thích',
    )
    expect(stripInternalNotes('[System] stop now.\n\nTrả lời đây.')).toBe('Trả lời đây.')
    expect(stripInternalNotes('Tool gathering has stopped. Answer now.\n\nCó 2 tệp.')).toBe(
      'Có 2 tệp.',
    )
    expect(stripInternalNotes('Answer the latest user request directly in plain sentences.')).toBe(
      '',
    )
  })
  it('holds back a partial marker and releases ordinary text', () => {
    expect(stripInternalNotes('[')).toBe('')
    expect(stripInternalNotes('[Current st')).toBe('')
    expect(stripInternalNotes('[Current state. still open')).toBe('')
    expect(stripInternalNotes('(completed tool')).toBe('')
    expect(stripInternalNotes('[1] Có ba tệp.')).toBe('[1] Có ba tệp.')
    expect(stripInternalNotes('(Ghi chú) nội dung')).toBe('(Ghi chú) nội dung')
    expect(stripInternalNotes('Chào')).toBe('Chào')
  })
  it('treats a lone partial marker as plain text once the turn is over', () => {
    expect(stripInternalNotes('A')).toBe('')
    expect(stripInternalNotes('A', true)).toBe('A')
    expect(stripInternalNotes('[', true)).toBe('[')
    expect(stripInternalNotes('(completed tool', true)).toBe('(completed tool')
    expect(stripInternalNotes(CONTEXT_SUPERSEDES_NOTE, true)).toBe('')
  })
  it('keeps the loop constants and this list in step', () => {
    expect(stripInternalNotes(COMPLETED_VIA_TOOLS_TEXT)).toBe('')
  })
})
