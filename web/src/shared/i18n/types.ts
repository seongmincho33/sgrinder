import type { en } from './locales/en/messages'
import type { TERM_TEXTS } from './locales/en/terms'
import type { SERVER_MESSAGES } from './locales/en/server'

export type MessageKey = keyof typeof en
export type Messages = Record<MessageKey, string>

export interface TermText {
  /** 툴팁 제목 */
  title: string
  /** 한 줄 요약 (목록, 검색용) */
  summary: string
  /** 본문. 문단은 빈 줄로 나눔. [[id]] 또는 [[id|보일 글자]] 로 다른 용어를 걸 수 있음 */
  body: string
}
export type TermTexts = Record<keyof typeof TERM_TEXTS, TermText>

/** 컨트롤러가 영어로 보내는 문구 → 번역 */
export type ServerMessages = Record<(typeof SERVER_MESSAGES)[number], string>

/** 언어 하나. 키가 하나라도 빠지면 타입 검사에서 걸립니다. */
export interface Locale {
  messages: Messages
  terms: TermTexts
  /** 영어는 원문 그대로라 null */
  server: ServerMessages | null
}
