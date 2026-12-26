import type { Locale } from './types'
import en from './locales/en'

/** Languages to choose from. label is the name in that language, english is the name given to the AI assistant. */
export const LANGUAGES = [
  { code: 'en', label: 'English', english: 'English' },
  { code: 'ko', label: '한국어', english: 'Korean' },
  { code: 'ja', label: '日本語', english: 'Japanese' },
  { code: 'zh-CN', label: '简体中文', english: 'Simplified Chinese' },
  { code: 'es', label: 'Español', english: 'Spanish' },
  { code: 'pt-BR', label: 'Português (Brasil)', english: 'Brazilian Portuguese' },
  { code: 'fr', label: 'Français', english: 'French' },
  { code: 'de', label: 'Deutsch', english: 'German' },
] as const

export type LanguageCode = (typeof LANGUAGES)[number]['code']

const STORAGE = 'sgrinder.lang'

/** English is always included, and only the one other language that was chosen is downloaded. */
const LOADERS: Record<Exclude<LanguageCode, 'en'>, () => Promise<{ default: Locale }>> = {
  ko: () => import('./locales/ko'),
  ja: () => import('./locales/ja'),
  'zh-CN': () => import('./locales/zh-CN'),
  es: () => import('./locales/es'),
  'pt-BR': () => import('./locales/pt-BR'),
  fr: () => import('./locales/fr'),
  de: () => import('./locales/de'),
}

export const loadLocale = async (code: LanguageCode): Promise<Locale> => (code === 'en' ? en : (await LOADERS[code]()).default)

let code: LanguageCode = 'en'
let locale: Locale = en

export const isLanguageCode = (v: unknown): v is LanguageCode => LANGUAGES.some((l) => l.code === v)

export const languageCode = () => code
export const currentLocale = () => locale

function saved(): LanguageCode {
  try {
    const v = localStorage.getItem(STORAGE)
    return isLanguageCode(v) ? v : 'en'
  } catch {
    return 'en'
  }
}

/** Changes it without reloading (for tests) */
export async function switchLocale(next: LanguageCode) {
  locale = await loadLocale(next)
  code = next
}

/**
 * Loads the saved language. It must finish before the app modules load (top-level constants use UI text too).
 * First-time visitors see English, whatever their browser's language is.
 */
export async function initLocale() {
  const next = saved()
  try {
    locale = await loadLocale(next)
    code = next
  } catch {
    /* fall back to English if the language file cannot be loaded */
  }
  document.documentElement.lang = code
}

/** Changes the language and reloads the page. The address stays the same, so the user returns to the same screen. */
export function changeLanguage(next: LanguageCode) {
  localStorage.setItem(STORAGE, next)
  location.reload()
}
