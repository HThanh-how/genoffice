import type { Lang } from '@genoffice/i18n'
import { copy as zh } from './local-backend/zh'
import { copy as en } from './local-backend/en'
import { copy as ja } from './local-backend/ja'
import { copy as ko } from './local-backend/ko'
import { copy as fr } from './local-backend/fr'
import { copy as de } from './local-backend/de'
import { copy as es } from './local-backend/es'
import { copy as th } from './local-backend/th'
import { copy as id } from './local-backend/id'
import { copy as ru } from './local-backend/ru'
import { copy as ar } from './local-backend/ar'
import { copy as pt } from './local-backend/pt'
import { copy as it } from './local-backend/it'
import { copy as pl } from './local-backend/pl'
import { copy as cs } from './local-backend/cs'
import { copy as nl } from './local-backend/nl'
import { copy as ms } from './local-backend/ms'
import { copy as he } from './local-backend/he'
import { copy as hi } from './local-backend/hi'
import { copy as zhTW } from './local-backend/zh-TW'
import { copy as vi } from './local-backend/vi'
import { copy as tr } from './local-backend/tr'
import { copy as hu } from './local-backend/hu'

const copies = {
  zh,
  en,
  ja,
  ko,
  fr,
  de,
  es,
  th,
  id,
  ru,
  ar,
  pt,
  it,
  pl,
  cs,
  nl,
  ms,
  he,
  hi,
  'zh-TW': zhTW,
  vi,
  tr,
  hu,
} satisfies Record<Lang, Record<keyof typeof en, string>>

export const localBackendCopy = (lang: Lang): Record<keyof typeof en, string> => copies[lang]
