import { describe, expect, it } from 'vitest'
import type { ConnPath, ConnTry, ConnView } from '@/shared/api'
import { differ, onlyBadAddress, parts, problems } from './words'

const path = (over: Partial<ConnPath> = {}): ConnPath => ({
  url: 'https://shop.test/a', hops: [], notes: [], stages: [],
  seen: { addresses: [], address: '10.0.1.7', from: '10.0.2.5', tls_version: null, certificate: null, status: null, server: null, content_type: null, title: null, text: null, keeps_open: null },
  ...over,
})
const t = (over: Partial<ConnTry>): ConnTry => ({
  at_ms: 0, address: null, name_ms: null, connect_ms: null, tls_ms: null, reply_ms: null, total_ms: 0, status: null, code: null, resent: null, rtt_ms: null, ...over,
})

describe('problems', () => {
  it('starts with the step that ends the way, and fills in the question', () => {
    const p = problems(
      path({
        stages: [
          { step: 'port', state: 'warn', code: 'some_dead', ms: 1, detail: null },
          { step: 'encryption', state: 'fail', code: 'cert_name', ms: 1, detail: null },
        ],
      }),
      'a1',
    )
    expect(p.map((x) => x.code)).toEqual(['cert_name', 'some_dead'])
    const [silent] = problems(path({ stages: [{ step: 'port', state: 'fail', code: 'silent', ms: 1, detail: null }] }), 'a1')
    expect(silent.ask).toContain('a1 (10.0.2.5)')
    expect(silent.ask).toContain('shop.test (10.0.1.7), port 443')
    expect(silent.ask).not.toMatch(/[{}]/)
  })
})

describe('tries', () => {
  it('names an address only when others of the name worked', () => {
    const bad = t({ code: 'refused', address: '1.1.1.1' })
    expect(onlyBadAddress([bad, t({ address: '2.2.2.2' })])).toBe('1.1.1.1')
    expect(onlyBadAddress([bad, t({ address: '1.1.1.1' })])).toBeNull()
    expect(onlyBadAddress([bad, bad])).toBeNull()
  })
  it('splits a try without losing time', () => {
    const p = parts(t({ name_ms: 1, connect_ms: 2, tls_ms: 3, reply_ms: 10, total_ms: 20 }))
    expect(p).toEqual({ connect: 6, reply: 10, rest: 4 })
  })
})

describe('differ', () => {
  const v = (agent: string, verdict: ConnView['verdict']) => ({ agent, verdict }) as ConnView
  it('speaks up only when it works from some places and not from others', () => {
    expect(differ([v('a', 'good'), v('b', 'fail'), v('c', 'warn')])).toEqual({ good: 'a, c', bad: 'b' })
    expect(differ([v('a', 'fail'), v('b', 'fail')])).toBeNull()
    expect(differ([v('a', 'good'), v('b', null)])).toBeNull()
  })
})
