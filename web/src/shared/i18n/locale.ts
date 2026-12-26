import type { Locale } from './types'
import en from './locales/en'

/** 고를 수 있는 언어. label 은 그 언어로 적은 이름, english 는 AI 도우미에게 알려 줄 이름. */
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

/** 영어는 늘 들어 있고, 나머지는 고른 언어 하나만 내려받습니다. */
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

/** 다시 불러오지 않고 바꿈 (테스트용) */
export async function switchLocale(next: LanguageCode) {
  locale = await loadLocale(next)
  code = next
}

/**
 * 저장해 둔 언어를 불러옵니다. 앱 모듈보다 먼저 끝나야 합니다(모듈 맨 위의 상수에서도 문구를 쓰므로).
 * 처음 온 사람은 브라우저 언어와 상관없이 영어로 봅니다.
 */
export async function initLocale() {
  const next = saved()
  try {
    locale = await loadLocale(next)
    code = next
  } catch {
    /* 언어 파일을 못 받으면 영어로 */
  }
  document.documentElement.lang = code
}

/** 언어를 바꾸고 화면을 다시 불러옵니다. 주소는 그대로라 보던 화면으로 돌아옵니다. */
export function changeLanguage(next: LanguageCode) {
  localStorage.setItem(STORAGE, next)
  location.reload()
}
