import type { SecurityCheck, SecurityState } from '../security'
import type { TestRun } from '../types'

export const targetsOf = (script: string) =>
  [...new Set([...script.matchAll(/["'](https?:\/\/[^/"'\s]+)/g)].map((m) => m[1]))].slice(0, 3)

export const securityState = (run: TestRun): SecurityState =>
  structuredClone({ check: run.security ?? null, targets: targetsOf(run.script) })

const base = (): SecurityCheck => ({
  status: 'running', started_at_unix_ms: Date.now(), finished_at_unix_ms: null, agent: null, error: null, sites: [], flaws_date: null,
})

/** Shows an example result after a moment. Nothing is contacted. */
export function startCheck(run: TestRun) {
  const c = (run.security = base())
  setTimeout(() => {
    Object.assign(c, {
      status: 'done',
      finished_at_unix_ms: Date.now(),
      agent: 'agent-1',
      flaws_date: '2026-12-20',
      sites: targetsOf(run.script).map((origin) => ({
        origin,
        address: '10.0.1.7',
        place: 'private',
        error: null,
        checked: { doors: true, encryption: true, web: true, version: false },
        findings: [
          { id: 'db_open', level: 'check', detail: 'MySQL 3306, Redis 6379' },
          { id: 'cookie_flags', level: 'check', detail: 'SESSION (HttpOnly)' },
          { id: 'missing_headers', level: 'note', detail: 'X-Content-Type-Options' },
        ],
        flaws: [],
      })),
    } satisfies Partial<SecurityCheck>)
  }, 2500)
}
