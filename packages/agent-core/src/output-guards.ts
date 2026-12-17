/**
 * Output guards of the agent loop: detect a model stuck repeating itself and
 * keep the loop's own bracketed notes from being echoed back to the user.
 */

const WINDOW = 120
const SCAN = 16 * 1024
/** Fewer distinct characters than this is formatting (rules, dot leaders), not prose. */
const MIN_DISTINCT = 8

/**
 * Index where a repetition loop starts (end of the first copy), or -1. The last
 * WINDOW characters are the probe: a loop is the probe appearing `copies` times
 * in the recent text (overlapping matches count: a unit shorter than the probe
 * repeats it at every period). Cost is one bounded indexOf scan.
 */
export function findRepeatedPassage(text: string, copies = 3): number {
  if (!Number.isFinite(copies) || copies < 2 || text.length < WINDOW * copies) return -1
  const probe = text.slice(-WINDOW)
  if (new Set(probe).size < MIN_DISTINCT) return -1
  const base = Math.max(0, text.length - SCAN)
  const hay = text.slice(base)
  let count = 0
  let first = -1
  for (let from = 0; ;) {
    const at = hay.indexOf(probe, from)
    if (at < 0) return -1
    if (first < 0) first = at
    if (++count >= copies) return base + first + WINDOW
    from = at + 1
  }
}

/**
 * Notes the loop (or a provider) injects into the conversation, with how each ends.
 * A small model sometimes answers with exactly such a note; it is never an answer.
 */
const INTERNAL_NOTES: ReadonlyArray<{
  prefix: string
  end: 'bracket' | 'paragraph' | 'self' | 'rest'
}> = [
  // the model also paraphrases the note ("[Current state: …]"), so match the stem only
  { prefix: '[Current state', end: 'bracket' },
  { prefix: '[Summary of earlier conversation', end: 'bracket' },
  { prefix: '[Document context attached to this earlier request omitted;', end: 'bracket' },
  { prefix: '[ERROR: Agent failed', end: 'bracket' },
  { prefix: '[System]', end: 'paragraph' },
  // tail notes the loop appends to a request (FORCE_TEXT_NOTE / ANSWER_DIRECTLY_NOTE in loop.ts)
  { prefix: 'Tool gathering has stopped.', end: 'paragraph' },
  { prefix: 'Answer the latest user request', end: 'paragraph' },
  // a tool call written out as prose: the grammar did not catch it, nothing will run it, and it is no answer
  { prefix: '<tool_call>', end: 'rest' },
  // COMPLETED_VIA_TOOLS_TEXT, the placeholder stored for an assistant turn without prose
  { prefix: '(completed tool actions; no text reply)', end: 'self' },
]

/**
 * Text with leading internal notes removed. A text that is still only the start
 * of such a note (the marker may arrive split across deltas) is held back as ''
 * while streaming; `final` says the turn is over, so a lone "A" or "[" is just text.
 */
export function stripInternalNotes(text: string, final = false): string {
  let value = text.trimStart()
  for (;;) {
    const note = INTERNAL_NOTES.find(({ prefix }) => value.startsWith(prefix))
    if (!note)
      return !final && INTERNAL_NOTES.some(({ prefix }) => prefix.startsWith(value)) ? '' : value
    let end: number
    if (note.end === 'rest') return ''
    if (note.end === 'self') end = note.prefix.length
    else if (note.end === 'bracket') end = value.indexOf(']') + 1 || -1
    else end = value.search(/\n\s*\n|$/)
    if (end < 0) return ''
    value = value.slice(end).trimStart()
  }
}
