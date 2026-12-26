import { cloneElement, createElement, Fragment, isValidElement, type ReactNode } from 'react'
import { splitMessage, type MessageArgs } from './format'
import { currentLocale, languageCode } from './locale'
import { SERVER_MESSAGES } from './locales/en/server'
import type { MessageKey } from './types'

let rules: { code: string; value: Intl.PluralRules } | undefined
function pluralRules() {
  const code = languageCode()
  if (rules?.code !== code) rules = { code, value: new Intl.PluralRules(code) }
  return rules.value
}

/** UI text in the current language (string) */
export function tx(key: MessageKey, args: MessageArgs = {}): string {
  return splitMessage(currentLocale().messages[key], args, pluralRules()).join('')
}

/** Capitalizes the first letter of a term at the start of a message ("objectifs récents" → "Objectifs récents"). Symbols such as p95 stay as they are. */
function capitalized(node: ReactNode): ReactNode {
  if (!isValidElement<{ children?: ReactNode }>(node) || typeof node.type === 'string') return node
  const text = node.props.children
  if (typeof text !== 'string' || !/^\p{Ll}\p{L}{2}/u.test(text)) return node
  return cloneElement(node, undefined, text[0].toLocaleUpperCase(languageCode()) + text.slice(1))
}

/** For putting elements such as terms and links into a message. The translation decides the word order. */
export function tr(key: MessageKey, args: Record<string, ReactNode>): ReactNode {
  const [first, ...rest] = splitMessage<ReactNode>(currentLocale().messages[key], args, pluralRules())
  return createElement(Fragment, null, capitalized(first), ...rest)
}

// ── Messages from the controller ──────────────────────────────────

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** "Script {path} not found" → /^Script ([\s\S]*?) not found$/ */
const patterns = SERVER_MESSAGES.map((text) => {
  const names: string[] = []
  const re = text
    .split(/(\{\w+\})/)
    .map((p) => {
      const m = /^\{(\w+)\}$/.exec(p)
      if (!m) return escape(p)
      names.push(m[1])
      return '([\\s\\S]*?)'
    })
    .join('')
  return { text, names, re: new RegExp(`^${re}$`) }
})
  // Start with the ones that have the most fixed text (the most specific)
  .sort((a, b) => b.text.replace(/\{\w+\}/g, '').length - a.text.replace(/\{\w+\}/g, '').length)

/**
 * The controller creates and stores logs and errors in English only. Known messages are translated when they are shown.
 * Unknown ones (engine and OS errors, records of older versions) stay as they are. A known message inside a value slot is translated too.
 */
export function serverText(message: string): string {
  const table = currentLocale().server
  if (!table || !message) return message
  for (const p of patterns) {
    const m = p.re.exec(message)
    if (!m) continue
    const args = Object.fromEntries(p.names.map((n, i) => [n, m[i + 1] === message ? message : serverText(m[i + 1])]))
    return splitMessage(table[p.text], args, pluralRules()).join('')
  }
  return message
}
