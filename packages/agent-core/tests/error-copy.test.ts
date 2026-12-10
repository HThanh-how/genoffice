/// <reference types="vite/client" />
import { afterEach, describe, expect, it } from 'vitest'
import { copy as en } from '../src/i18n/loop-errors/en'
import {
  agentErrorText,
  normalizeAgentLang,
  setAgentErrorLanguage,
  type AgentErrorKey,
} from '../src/error-copy'

const modules = import.meta.glob<{ copy: Record<string, string> }>('../src/i18n/loop-errors/*.ts', {
  eager: true,
})
const entries = Object.entries(modules).map(
  ([path, m]) => [path.split('/').pop()!, m.copy] as const,
)
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort()

afterEach(() => setAgentErrorLanguage(undefined))

describe('loop error copy', () => {
  it('ships all 23 interface languages with the same keys and no empty text', () => {
    expect(entries).toHaveLength(23)
    for (const [file, copy] of entries) {
      expect(Object.keys(copy).sort(), file).toEqual(Object.keys(en).sort())
      for (const [key, text] of Object.entries(copy)) {
        expect(text.trim(), `${file}:${key}`).not.toBe('')
        // {n} / {mib} must survive translation (en may carry extra words such as {kind})
        for (const name of placeholders(text))
          expect(placeholders(en[key as AgentErrorKey]), `${file}:${key}`).toContain(name)
        if (/\{n\}|\{mib\}/.test(en[key as AgentErrorKey]))
          expect(text, `${file}:${key}`).toMatch(/\{n\}|\{mib\}/)
      }
    }
  })

  it('every language differs from English for the user-facing texts', () => {
    for (const [file, copy] of entries.filter(([f]) => f !== 'en.ts')) {
      expect(copy.noReply, file).not.toBe(en.noReply)
      expect(copy.generationLimit, file).not.toBe(en.generationLimit)
    }
  })

  it('normalizes locales the way the app does', () => {
    expect(normalizeAgentLang('vi-VN')).toBe('vi')
    expect(normalizeAgentLang('zh_Hant_TW')).toBe('zh-TW')
    expect(normalizeAgentLang('zh-CN')).toBe('zh')
    expect(normalizeAgentLang('iw')).toBe('he')
    expect(normalizeAgentLang('in-ID')).toBe('id')
    expect(normalizeAgentLang('constructor')).toBe('en')
    expect(normalizeAgentLang(undefined)).toBe('en')
  })

  it('substitutes parameters and resolves the language hook then English', () => {
    expect(agentErrorText('allErrors', 'en', { n: 8 })).toContain('8 turns')
    setAgentErrorLanguage(() => 'vi')
    expect(agentErrorText('noReply')).toBe(agentErrorText('noReply', 'vi'))
    setAgentErrorLanguage(() => {
      throw new Error('boom')
    })
    expect(agentErrorText('noReply')).toBe(en.noReply)
  })
})
