import { describe, expect, it } from 'vitest'
import { LOCAL_LOOP_GUARDS, createIpcTransport } from '../src'

describe('local loop guards', () => {
  const make = (settings: unknown) =>
    createIpcTransport({ getSettings: () => settings } as never).loopGuards?.()

  it('are what the transport reports for the local provider only', () => {
    expect(make({ provider: 'local' })).toBe(LOCAL_LOOP_GUARDS)
    expect(make({ provider: 'claude' })).toBeUndefined()
    expect(make({ provider: 'gemini' })).toBeUndefined()
    expect(make(null)).toBeUndefined()
  })

  it('stop tool loops early and cap runaway text', () => {
    expect(LOCAL_LOOP_GUARDS.maxToolTurnsWithoutText).toBeLessThanOrEqual(3)
    expect(LOCAL_LOOP_GUARDS.maxUnproductiveToolTurns).toBeLessThanOrEqual(2)
    expect(LOCAL_LOOP_GUARDS.maxIdenticalToolCalls).toBe(1)
    expect(LOCAL_LOOP_GUARDS.structuredToolFailures).toBe(true)
    // 2048 local tokens never reach this many characters in a real answer
    expect(LOCAL_LOOP_GUARDS.maxTextChars).toBeGreaterThanOrEqual(8 * 1024)
    expect(LOCAL_LOOP_GUARDS.repeatedPassageCopies).toBeLessThanOrEqual(4)
  })
})
