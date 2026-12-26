export type MessageArgs = Record<string, string | number>

const TOKEN = /\{(\w+)(?:\|([^{}|]*)\|([^{}|]*))?\}/g

/** Whether the number takes the 'one' form. Also accepts formatted strings ("1", "1,234"). */
function isOne(v: unknown, rules: Intl.PluralRules): boolean {
  if (typeof v === 'number') return rules.select(v) === 'one'
  return String(v) === '1'
}

/**
 * Splits a message into parts. {name} becomes a value, and {n|agent|agents} the first word if n is one, otherwise the second.
 * Unknown names stay as they are (so that a translation mistake is visible on the screen).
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
