import type { SecurityCheck, SecurityOptions, SecurityRequest, SecuritySummary } from '../security'
import type { TestRun } from '../types'

const checks: SecurityCheck[] = []

export const securityList = (): SecuritySummary[] =>
  checks.map((c) => ({
    id: c.id, origin: c.site.origin, status: c.status, started_at_unix_ms: c.started_at_unix_ms, agent: c.agent, error: c.error,
    found: c.result?.findings.length ?? 0,
    to_check: c.result?.findings.filter((f) => f.level === 'check').length ?? 0,
  }))

export function securityGet(id: string): SecurityCheck {
  const c = checks.find((x) => x.id === id)
  if (!c) throw new Error('Security check not found')
  return structuredClone(c)
}

export function securityDelete(id: string) {
  const i = checks.findIndex((x) => x.id === id)
  if (i >= 0) checks.splice(i, 1)
}

export function securityOptions(runs: TestRun[], busy: boolean): SecurityOptions {
  const servers: SecurityOptions['servers'] = []
  for (const r of runs)
    for (const [, address] of r.script.matchAll(/["'](https?:\/\/[^/"'\s]+)/g))
      if (!servers.some((s) => s.address === address)) servers.push({ address, ip: null, test_id: r.id, test_name: r.name })
  return { servers: servers.slice(0, 6), agents: [{ id: 'agent-1', name: 'agent-1', localhost: true }], load_test_running: busy }
}

/** Shows an example result after a moment. Nothing is contacted. */
export function securityStart(r: SecurityRequest): SecurityCheck {
  const url = new URL(r.address.includes('://') ? r.address : `http://${r.address}`)
  const c: SecurityCheck = {
    id: `${Date.now()}-1`, site: { origin: url.origin, path: null }, ip: r.ip || null, status: 'running',
    started_at_unix_ms: Date.now(), finished_at_unix_ms: null, agent: 'agent-1', error: null, result: null,
  }
  checks.unshift(c)
  setTimeout(() => {
    c.status = 'done'
    c.finished_at_unix_ms = Date.now()
    c.result = {
      address: r.ip || '10.0.1.7',
      place: 'private',
      checked: { doors: true, encryption: true, web: true, version: false },
      findings: [
        { id: 'db_open', level: 'check', detail: 'MySQL 3306, Redis 6379' },
        { id: 'cookie_flags', level: 'check', detail: 'SESSION (HttpOnly)' },
        { id: 'missing_headers', level: 'note', detail: 'X-Content-Type-Options' },
      ],
      flaws: [],
    }
  }, 2500)
  return structuredClone(c)
}
