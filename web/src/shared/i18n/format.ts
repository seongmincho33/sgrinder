export type MessageArgs = Record<string, string | number>

const TOKEN = /\{(\w+)(?:\|([^{}|]*)\|([^{}|]*))?\}/g

/** 'one' 이 되는 수인지. 이미 표기된 문자열("1", "1,234")도 받습니다. */
function isOne(v: unknown, rules: Intl.PluralRules): boolean {
  if (typeof v === 'number') return rules.select(v) === 'one'
  return String(v) === '1'
}

/**
 * 문구를 조각으로 나눕니다. {name} 은 값으로, {n|agent|agents} 는 n 이 하나일 때 앞, 아니면 뒤 낱말로 바뀝니다.
 * 모르는 이름은 그대로 둡니다(번역 실수를 화면에서 알아볼 수 있게).
 */
export function splitMessage<T>(text: string, args: Record<string, T>, rules: Intl.PluralRules): (string | T)[] {
  const out: (string | T)[] = []
  let last = 0
  for (const m of text.matchAll(TOKEN)) {
    const [raw, name, one, other] = m
    if (!(name in args)) continue
    if (m.index > last) out.push(text.slice(last, m.index))
    out.push(one === undefined ? args[name] : isOne(args[name], rules) ? one : other)
    last = m.index + raw.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}
