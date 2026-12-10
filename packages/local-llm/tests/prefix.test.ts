import { describe, expect, it } from 'vitest'
import { commonPrefixLength, stablePrefix } from '../src/host/prefix'
import { DEFAULT_LOCAL_OPTIONS, localOptions } from '../src/protocol'

describe('prompt prefix', () => {
  it('measures the shared start of two token sequences', () => {
    expect(commonPrefixLength([1, 2, 3], [1, 2, 3])).toBe(3)
    expect(commonPrefixLength([1, 2, 3, 4], [1, 2, 9])).toBe(2)
    expect(commonPrefixLength([], [1])).toBe(0)
    expect(commonPrefixLength([5], [6])).toBe(0)
  })

  it('keeps what two different user messages share, minus the last token', () => {
    // system turn + tools, then the user header, then text that differs
    const system = [10, 11, 12, 13, 14, 15]
    const a = [...system, 7, 100, 101]
    const b = [...system, 7, 200]
    expect(stablePrefix(a, b)).toEqual([...system])
    expect(stablePrefix([1, 2], [1, 2])).toEqual([1])
    expect(stablePrefix([1], [2])).toEqual([])
  })
})

describe('local options', () => {
  it('turns tool routing and prewarm on unless they are explicitly switched off', () => {
    expect(DEFAULT_LOCAL_OPTIONS).toMatchObject({ toolRouting: true, prewarm: true })
    expect(localOptions()).toMatchObject({ toolRouting: true, prewarm: true })
    expect(localOptions({ toolRouting: false })).toMatchObject({
      toolRouting: false,
      prewarm: true,
    })
    expect(localOptions({ prewarm: false })).toMatchObject({ toolRouting: true, prewarm: false })
    expect(localOptions({ toolRouting: 'no' as never }).toolRouting).toBe(true)
  })
})
