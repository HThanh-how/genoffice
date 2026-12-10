// User-visible local-model errors (23 languages). Pure module, safe for renderers: the
// application installs its UI language once with setLocalErrorLanguage(); until then, English.
import { copy as l0 } from './i18n/local-errors/en'
import { copy as l1 } from './i18n/local-errors/vi'
import { copy as l2 } from './i18n/local-errors/zh'
import { copy as l3 } from './i18n/local-errors/zh-TW'
import { copy as l4 } from './i18n/local-errors/hu'
import { copy as l5 } from './i18n/local-errors/de'
import { copy as l6 } from './i18n/local-errors/fr'
import { copy as l7 } from './i18n/local-errors/es'
import { copy as l8 } from './i18n/local-errors/it'
import { copy as l9 } from './i18n/local-errors/pt'
import { copy as l10 } from './i18n/local-errors/nl'
import { copy as l11 } from './i18n/local-errors/pl'
import { copy as l12 } from './i18n/local-errors/cs'
import { copy as l13 } from './i18n/local-errors/ru'
import { copy as l14 } from './i18n/local-errors/tr'
import { copy as l15 } from './i18n/local-errors/ja'
import { copy as l16 } from './i18n/local-errors/ko'
import { copy as l17 } from './i18n/local-errors/id'
import { copy as l18 } from './i18n/local-errors/ms'
import { copy as l19 } from './i18n/local-errors/th'
import { copy as l20 } from './i18n/local-errors/ar'
import { copy as l21 } from './i18n/local-errors/he'
import { copy as l22 } from './i18n/local-errors/hi'

export type LocalErrorKey = keyof typeof l0

const copies: Record<string, Record<LocalErrorKey, string>> = {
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

const KEY_BY_CODE: Record<string, LocalErrorKey> = {
  BUSY: 'busy',
  NOT_READY: 'notReady',
  CONTEXT_OVERFLOW: 'contextOverflow',
  INSUFFICIENT_RAM: 'insufficientRam',
  NATIVE_CRASH: 'nativeCrash',
  MODEL_MISSING: 'modelDamaged',
  MODEL_CHECKSUM: 'modelDamaged',
  MODEL_SIZE: 'modelDamaged',
}

function normalize(raw: string | null | undefined): string {
  const value = raw?.trim().toLowerCase().replace(/_/g, '-')
  if (!value) return 'en'
  if (/^zh-(tw|hk|mo|hant)/.test(value)) return 'zh-TW'
  const base = value.split('-')[0]!
  const code = base === 'in' ? 'id' : base === 'iw' ? 'he' : base
  return Object.hasOwn(copies, code) ? code : 'en'
}

let language: () => string = () => 'en'
export function setLocalErrorLanguage(get: () => string): void {
  language = get
}

/** Localized, actionable text for a LocalLlmError code; `fallback` when the code has none (RUNTIME, ABORTED…). */
export function localErrorText(code: string, fallback: string): string {
  const key = KEY_BY_CODE[code]
  if (!key) return fallback
  let raw: string | undefined
  try {
    raw = language()
  } catch {
    raw = undefined
  }
  return (copies[normalize(raw)] ?? copies['en']!)[key]
}
