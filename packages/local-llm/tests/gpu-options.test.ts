import { describe, expect, it } from 'vitest'
import { DEFAULT_LOCAL_OPTIONS, localOptions } from '../src/protocol'

describe('the gpu setting', () => {
  it('is "auto" for a new install: the GPU when it works, the CPU otherwise', () => {
    expect(DEFAULT_LOCAL_OPTIONS.gpu).toBe('auto')
    expect(localOptions().gpu).toBe('auto')
    expect(localOptions({}).gpu).toBe('auto')
  })

  it('keeps whatever someone chose, "cpu" included', () => {
    for (const gpu of ['cpu', 'auto', 'vulkan'] as const)
      expect(localOptions({ gpu }).gpu).toBe(gpu)
    // a saved configuration that never mentioned the backend does not turn into a choice of "cpu"
    expect(localOptions({ thinking: true }).gpu).toBe('auto')
  })

  it('ignores a value that is not a backend of this build', () => {
    expect(localOptions({ gpu: 'cuda' as never }).gpu).toBe('auto')
    expect(localOptions({ gpu: 3 as never }).gpu).toBe('auto')
  })
})
