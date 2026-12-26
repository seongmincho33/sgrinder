import type { en } from './locales/en/messages'
import type { TERM_TEXTS } from './locales/en/terms'
import type { SERVER_MESSAGES } from './locales/en/server'

export type MessageKey = keyof typeof en
export type Messages = Record<MessageKey, string>

export interface TermText {
  /** Tooltip title */
  title: string
  /** One-line summary (for the list and search) */
  summary: string
  /** Body. Paragraphs are separated by a blank line. [[id]] or [[id|shown text]] links to another term */
  body: string
}
export type TermTexts = Record<keyof typeof TERM_TEXTS, TermText>

/** Messages the controller sends in English → translation */
export type ServerMessages = Record<(typeof SERVER_MESSAGES)[number], string>

/** One language. The type check fails if any key is missing. */
export interface Locale {
  messages: Messages
  terms: TermTexts
  /** null for English, which is the original text */
  server: ServerMessages | null
}
