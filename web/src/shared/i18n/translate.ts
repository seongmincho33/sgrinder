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

/** 지금 언어의 문구 (문자열) */
export function tx(key: MessageKey, args: MessageArgs = {}): string {
  return splitMessage(currentLocale().messages[key], args, pluralRules()).join('')
}

/** 문구 맨 앞에 온 용어의 첫 글자를 대문자로 ("objectifs récents" → "Objectifs récents"). p95 같은 기호는 그대로 둡니다. */
function capitalized(node: ReactNode): ReactNode {
  if (!isValidElement<{ children?: ReactNode }>(node) || typeof node.type === 'string') return node
  const text = node.props.children
  if (typeof text !== 'string' || !/^\p{Ll}\p{L}{2}/u.test(text)) return node
  return cloneElement(node, undefined, text[0].toLocaleUpperCase(languageCode()) + text.slice(1))
}

/** 문구 안에 용어·링크 같은 요소를 끼워 넣을 때. 어순은 번역문이 정합니다. */
export function tr(key: MessageKey, args: Record<string, ReactNode>): ReactNode {
  const [first, ...rest] = splitMessage<ReactNode>(currentLocale().messages[key], args, pluralRules())
  return createElement(Fragment, null, capitalized(first), ...rest)
}

// ── 컨트롤러 문구 ─────────────────────────────────────────────────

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
  // 고정된 글자가 많은(더 구체적인) 것부터
  .sort((a, b) => b.text.replace(/\{\w+\}/g, '').length - a.text.replace(/\{\w+\}/g, '').length)

/**
 * 컨트롤러는 로그와 에러를 영어로만 만들고 저장합니다. 화면에 보일 때 아는 문구면 지금 언어로 바꿉니다.
 * 모르는 문구(엔진·OS 에러, 예전 버전 기록)는 그대로 둡니다. 값 자리에 또 아는 문구가 오면 그것도 바꿉니다.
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
