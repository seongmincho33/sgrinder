import type { ConnCode, ConnPath, ConnProblem, ConnStage, ConnStep, ConnTry, ConnView } from '@/shared/api'
import { tx, type MessageKey } from '@/shared/i18n'

/** Name, plain explanation and the word professionals use. In the order a request takes them */
export const STEPS: { step: ConnStep; name: MessageKey; about: MessageKey; tech: string }[] = [
  { step: 'name', name: 'conn.stepName', about: 'conn.aboutName', tech: 'DNS' },
  { step: 'port', name: 'conn.stepPort', about: 'conn.aboutPort', tech: 'TCP' },
  { step: 'encryption', name: 'conn.stepEncryption', about: 'conn.aboutEncryption', tech: 'TLS' },
  { step: 'answer', name: 'conn.stepAnswer', about: 'conn.aboutAnswer', tech: 'HTTP' },
  { step: 'content', name: 'conn.stepContent', about: 'conn.aboutContent', tech: 'Body' },
]

const OK: Record<ConnStep, MessageKey> = {
  name: 'conn.okName',
  port: 'conn.okPort',
  encryption: 'conn.okEncryption',
  answer: 'conn.okAnswer',
  content: 'conn.textFound',
}
const PLAIN: Partial<Record<ConnCode, MessageKey>> = {
  literal: 'conn.literal',
  pinned: 'conn.pinned',
  plain: 'conn.plain',
  not_reached: 'conn.notReached',
  look: 'conn.look',
  text_found: 'conn.textFound',
}

export const problemTitle = (c: ConnProblem) => tx(`connCode.${c}.title`)

/** Short words for the outcome of a step */
export function stageText(s: ConnStage): string {
  if (s.code === 'ok') return tx(OK[s.step])
  const plain = PLAIN[s.code]
  return plain ? tx(plain) : problemTitle(s.code as ConnProblem)
}

const NO_ASK = ['cert_unknown', 'text_unknown'] as const
type Askable = Exclude<ConnProblem, (typeof NO_ASK)[number]>
const askable = (c: ConnProblem): c is Askable => !(NO_ASK as readonly string[]).includes(c)

export interface Problem {
  code: ConnProblem
  step: ConnStep
  why: string
  /** Ready to be sent to whoever looks after the server or the network */
  ask: string | null
  detail: string | null
}

/** Steps with something to explain, the ones that end the way first */
export function problems(path: ConnPath, agent: string): Problem[] {
  const found = path.stages.filter((s) => s.state === 'fail' || s.state === 'warn' || s.code === 'cert_unknown' || s.code === 'text_unknown')
  found.sort((a, b) => Number(b.state === 'fail') - Number(a.state === 'fail'))
  return found.map((s) => {
    const code = s.code as ConnProblem
    return { code, step: s.step, why: tx(`connCode.${code}.why`), ask: askFor(code, path, agent), detail: s.detail }
  })
}

export function askFor(code: ConnProblem, path: ConnPath, agent: string): string | null {
  if (!askable(code)) return null
  const u = new URL(path.url)
  const { address, from } = path.seen
  const host = u.hostname.replace(/^\[|\]$/g, '')
  return tx(`connCode.${code}.ask`, {
    url: path.url,
    host,
    port: u.port || (u.protocol === 'https:' ? '443' : '80'),
    address: !address || address === host ? host : `${host} (${address})`,
    from: from ? `${agent} (${from})` : agent,
  })
}

/** The address all failures have in common, if others of the same name worked */
export function onlyBadAddress(tries: ConnTry[]): string | null {
  const bad = new Set(tries.filter((t) => t.code).map((t) => t.address))
  const good = new Set(tries.filter((t) => !t.code).map((t) => t.address))
  const [a] = bad
  return bad.size === 1 && a && good.size && !good.has(a) ? a : null
}

export interface Parts {
  connect: number
  reply: number
  rest: number
}

/** Splits a try into what the network does, what the server does, and receiving */
export function parts(t: ConnTry): Parts {
  const connect = (t.name_ms ?? 0) + (t.connect_ms ?? 0) + (t.tls_ms ?? 0)
  const reply = t.reply_ms ?? 0
  return { connect, reply, rest: Math.max(0, t.total_ms - connect - reply) }
}

const works = (v: ConnView) => v.verdict === 'good' || v.verdict === 'warn' || v.verdict === 'uneven'

/** Names of the agents it works from and of those it doesn't. null: all see the same */
export function differ(views: ConnView[]): { good: string; bad: string } | null {
  const done = views.filter((v) => v.verdict)
  const names = (ok: boolean) => done.filter((v) => works(v) === ok).map((v) => v.agent).join(', ')
  const [good, bad] = [names(true), names(false)]
  return good && bad ? { good, bad } : null
}
