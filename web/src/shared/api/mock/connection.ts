import type { ConnectionCheck, ConnectionOptions, ConnectionRequest, ConnectionSummary, ConnPath, ConnStage, ConnTry, ConnVerdict } from '../connection'
import type { TestRun } from '../types'
import { securityOptions } from './security'

const checks: ConnectionCheck[] = []
const ORDER: ConnVerdict[] = ['good', 'warn', 'uneven', 'flaky', 'fail']

export const connectionList = (): ConnectionSummary[] =>
  checks.map((c) => {
    const v = c.views.map((x) => x.verdict)
    return {
      id: c.id, url: c.url, status: c.status, started_at_unix_ms: c.started_at_unix_ms, agents: c.views.map((x) => x.agent), error: null,
      verdict: ORDER.findLast((o) => v.includes(o)) ?? null,
      agents_differ: new Set(v).size > 1,
    }
  })

export function connectionGet(id: string): ConnectionCheck {
  const c = checks.find((x) => x.id === id)
  if (!c) throw new Error('Connection check not found')
  return structuredClone(c)
}

export function connectionDelete(id: string) {
  const i = checks.findIndex((x) => x.id === id)
  if (i >= 0) checks.splice(i, 1)
}

export const connectionOptions = (runs: TestRun[], busy: boolean): ConnectionOptions => ({
  servers: securityOptions(runs, busy).servers,
  agents: ['agent-1', 'agent-2'].map((id) => ({ id, name: id, localhost_is_computer: true })),
  max_agents: 4,
  load_test_running: busy,
})

function end(c: ConnectionCheck) {
  for (const v of c.views) {
    if (!v.running) continue
    v.running = false
    v.verdict = v.path?.stages.some((s) => s.state === 'fail') ? 'fail' : 'good'
  }
  c.status = 'done'
  c.finished_at_unix_ms = Date.now()
}

export function connectionStop(id: string) {
  const c = checks.find((x) => x.id === id)
  if (c?.status === 'running') end(c)
}

/** Shows an example result step by step: fine from the first agent, blocked for the second. Nothing is contacted. */
export function connectionStart(r: ConnectionRequest): ConnectionCheck {
  const url = new URL(r.address.includes('://') ? r.address : `http://${r.address}`)
  const agents = r.agent_ids?.length ? r.agent_ids : ['agent-1', 'agent-2']
  const c: ConnectionCheck = {
    id: `${Date.now()}-1`, url: url.href, ip: r.ip || null, expect: r.expect || null, tries: r.tries ?? 20, status: 'running',
    started_at_unix_ms: Date.now(), finished_at_unix_ms: null,
    views: agents.map((a) => ({ agent_id: a, agent: a, running: true, error: null, path: null, tries: [], verdict: null, steady: null })),
  }
  checks.unshift(c)
  const st = (step: ConnStage['step'], code: ConnStage['code'], state: ConnStage['state'], ms: number | null = null): ConnStage => ({ step, code, state, ms, detail: null })
  const good = [st('name', 'ok', 'ok', 3), st('port', 'ok', 'ok', 1.2), st('encryption', 'plain', 'skipped'), st('answer', 'ok', 'ok', 14), st('content', 'look', 'unknown')]
  const blocked = [st('name', 'ok', 'ok', 3), st('port', 'silent', 'fail', 5000), ...(['encryption', 'answer', 'content'] as const).map((s) => st(s, 'not_reached', 'not_reached'))]
  let n = 0
  const timer = setInterval(() => {
    if (c.status !== 'running') return clearInterval(timer)
    n++
    c.views.forEach((v, i) => {
      const bad = i > 0
      const path: ConnPath = {
        url: url.href, hops: [], notes: [], stages: (bad ? blocked : good).slice(0, n),
        seen: {
          addresses: [['10.0.1.7', bad ? 'silent' : 'ok']], address: '10.0.1.7', from: `10.0.${i + 1}.5`, tls_version: null, certificate: null,
          status: bad ? null : 200, server: bad ? null : 'nginx', content_type: null, title: bad ? null : 'Shop', text: null, keeps_open: bad ? null : true,
        },
      }
      v.path = path
      if (n <= 5 || v.tries.length >= (bad ? 5 : c.tries)) return
      const ms = 10 + Math.random() * 8
      const t: ConnTry = bad
        ? { at_ms: n * 250, address: '10.0.1.7', name_ms: 1, connect_ms: 5000, tls_ms: null, reply_ms: null, total_ms: 5001, status: null, code: 'silent', resent: 2, rtt_ms: 0 }
        : { at_ms: n * 250, address: '10.0.1.7', name_ms: 1, connect_ms: 1.2, tls_ms: null, reply_ms: ms, total_ms: ms + 3, status: 200, code: null, resent: 0, rtt_ms: 0.8 }
      v.tries.push(t)
      const took = v.tries.filter((x) => !x.code).map((x) => x.total_ms).sort((a, b) => a - b)
      const failed = v.tries.length - took.length
      v.steady = {
        tries: v.tries.length, failed, reasons: failed ? { silent: failed } : {}, slow: 0, resent: failed * 2,
        fastest_ms: took[0] ?? null, median_ms: took[took.length >> 1] ?? null, slowest_ms: took.at(-1) ?? null,
      }
    })
    if (c.views[0].tries.length >= c.tries) end(c)
  }, 250)
  return structuredClone(c)
}
