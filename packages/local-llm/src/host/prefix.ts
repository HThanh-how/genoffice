/**
 * The part of a prompt every request of one conversation shares: the system turn with the tool
 * list. The model is hybrid (recurrent), so its state can only be rewound to a saved checkpoint:
 * evaluating this prefix once and checkpointing right after it lets the next question, and the
 * next conversation, start from there instead of from token 0.
 */

/** Evaluated per batch so a cancelled prewarm stops within about a second on a slow CPU. */
export const PREFIX_CHUNK_TOKENS = 128
/** Below this the prefix is not worth a checkpoint. */
export const MIN_PREFIX_TOKENS = 64

export function commonPrefixLength(a: readonly number[], b: readonly number[]): number {
  const max = Math.min(a.length, b.length)
  let at = 0
  while (at < max && a[at] === b[at]) at++
  return at
}

/**
 * Tokens shared by two renderings of the same system + tools with different user text. One token
 * is dropped from the end: the last shared token could still merge with the first character of a
 * real message (a newline, a space) and then differ from what a real request tokenizes to.
 */
export function stablePrefix<T extends number>(renderA: readonly T[], renderB: readonly T[]): T[] {
  const shared = commonPrefixLength(renderA, renderB)
  return renderA.slice(0, Math.max(0, shared - 1))
}
