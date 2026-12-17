// User-visible errors of the agent loop, localized (23 languages). The loop runs in
// renderers and in the main process; the language comes from, in order: the loop's
// own option, the hook installed by the main process (setAgentErrorLanguage), the
// page's <html lang>, the navigator language, then English.
import { copy as l0 } from './i18n/loop-errors/en'
import { copy as l1 } from './i18n/loop-errors/vi'
import { copy as l2 } from './i18n/loop-errors/zh'
import { copy as l3 } from './i18n/loop-errors/zh-TW'
import { copy as l4 } from './i18n/loop-errors/hu'
import { copy as l5 } from './i18n/loop-errors/de'
import { copy as l6 } from './i18n/loop-errors/fr'
import { copy as l7 } from './i18n/loop-errors/es'
import { copy as l8 } from './i18n/loop-errors/it'
import { copy as l9 } from './i18n/loop-errors/pt'
import { copy as l10 } from './i18n/loop-errors/nl'
import { copy as l11 } from './i18n/loop-errors/pl'
import { copy as l12 } from './i18n/loop-errors/cs'
import { copy as l13 } from './i18n/loop-errors/ru'
import { copy as l14 } from './i18n/loop-errors/tr'
import { copy as l15 } from './i18n/loop-errors/ja'
import { copy as l16 } from './i18n/loop-errors/ko'
import { copy as l17 } from './i18n/loop-errors/id'
import { copy as l18 } from './i18n/loop-errors/ms'
import { copy as l19 } from './i18n/loop-errors/th'
import { copy as l20 } from './i18n/loop-errors/ar'
import { copy as l21 } from './i18n/loop-errors/he'
import { copy as l22 } from './i18n/loop-errors/hi'

export type AgentErrorKey = keyof typeof l0

const copies: Record<string, Record<AgentErrorKey, string>> = {
  en: l0,
  vi: l1,
  zh: l2,
  'zh-TW': l3,
  hu: l4,
  de: l5,
  fr: l6,
  es: l7,
  it: l8,
  pt: l9,
  nl: l10,
  pl: l11,
  cs: l12,
  ru: l13,
  tr: l14,
  ja: l15,
  ko: l16,
  id: l17,
  ms: l18,
  th: l19,
  ar: l20,
  he: l21,
  hi: l22,
}

/** Map a raw locale ('vi-VN', 'zh_Hant', 'iw'…) to one of the 23 supported codes. */
export function normalizeAgentLang(raw: string | null | undefined): string {
  const value = raw?.trim().toLowerCase().replace(/_/g, '-')
  if (!value) return 'en'
  if (/^zh-(tw|hk|mo|hant)/.test(value)) return 'zh-TW'
  if (/^(in)(-|$)/.test(value)) return 'id'
  if (/^(iw)(-|$)/.test(value)) return 'he'
  const base = value.split('-')[0]!
  return Object.hasOwn(copies, base) ? base : 'en'
}

let hook: (() => string) | undefined
/** Installed by the process that knows the application's UI language (main process). */
export function setAgentErrorLanguage(get: (() => string) | undefined): void {
  hook = get
}

function ambientLanguage(): string | undefined {
  try {
    const doc = (globalThis as { document?: { documentElement?: { lang?: string } } }).document
    const nav = (globalThis as { navigator?: { language?: string } }).navigator
    return doc?.documentElement?.lang || nav?.language || undefined
  } catch {
    return undefined
  }
}

export function agentErrorText(
  key: AgentErrorKey,
  language?: string,
  params?: Record<string, string | number>,
): string {
  let raw: string | undefined = language
  if (!raw) {
    try {
      raw = hook?.()
    } catch {
      raw = undefined
    }
  }
  const table = copies[normalizeAgentLang(raw ?? ambientLanguage())] ?? copies['en']!
  const text = table[key] ?? copies['en']![key]
  return text.replace(/\{(\w+)\}/g, (m, name: string) => String(params?.[name] ?? m))
}
