import { DEFAULT_SLO, type Report, type Slo, type TestConfig, type TestRunSummary } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { fmtCompact, fmtMs, fmtPct, ratio } from '@/shared/lib'

export interface VerdictInput {
  requests: number
  errors: number
  p95_ms: number
  /** Average TPS */
  rps: number
  checkPasses: number
  checkFails: number
  /** Iterations, and how many of them a script error ended */
  iterations?: number
  scriptErrors?: number
  /** Agents the test asked for, and how many of them did not finish it */
  agents?: number
  lostAgents?: number
}

export interface VerdictItem {
  key: 'error-rate' | 'p95' | 'tps' | 'check' | 'script-error' | 'agents'
  label: string
  actual: string
  target: string
  ok: boolean
  /** Whether missing it means a failure or a warning */
  severity: 'fail' | 'warn'
}

export interface Verdict {
  level: 'pass' | 'warn' | 'fail' | 'none'
  items: VerdictItem[]
  /** Whether defaults were used because the test has no saved goals */
  defaulted: boolean
}

/**
 * Compares with the goals (SLO) and decides pass, warning or fail.
 * Missing a goal is a fail. Meeting the goals with some failed checks is a warning.
 * A script error means the scenario did not run as written, so it counts against the
 * error-rate goal. A lost agent means the server got less load than planned: always a fail.
 */
export function computeVerdict(v: VerdictInput, slo: Slo | undefined): Verdict {
  const s = slo ?? DEFAULT_SLO
  const items: VerdictItem[] = []
  const lost = v.lostAgents ?? 0
  const agents = Math.max(v.agents ?? 0, lost)
  if (lost > 0) {
    items.push({ key: 'agents', label: tx('common.agents'), actual: `${agents - lost} / ${agents}`, target: `${agents} / ${agents}`, ok: false, severity: 'fail' })
  }
  const scriptErrors = v.scriptErrors ?? 0
  if (scriptErrors > 0) {
    const max = s.max_error_rate_pct ?? 0
    const share = Math.min(1, scriptErrors / Math.max(1, v.iterations ?? 0))
    items.push({ key: 'script-error', label: tx('common.scriptErrors'), actual: fmtPct(share), target: `≤ ${max}%`, ok: share * 100 <= max, severity: s.max_error_rate_pct == null ? 'warn' : 'fail' })
  }
  if (v.requests <= 0) return { level: items.length ? 'fail' : 'none', items, defaulted: !slo }
  const err = ratio(v.errors, v.requests)
  if (s.max_error_rate_pct != null) {
    items.push({
      key: 'error-rate',
      label: tx('common.errorRate'),
      actual: fmtPct(err),
      target: `≤ ${s.max_error_rate_pct}%`,
      ok: err * 100 <= s.max_error_rate_pct,
      severity: 'fail',
    })
  }
  if (s.max_p95_ms != null) {
    items.push({ key: 'p95', label: 'p95', actual: fmtMs(v.p95_ms), target: `≤ ${fmtMs(s.max_p95_ms)}`, ok: v.p95_ms <= s.max_p95_ms, severity: 'fail' })
  }
  if (s.min_tps != null) {
    items.push({ key: 'tps', label: tx('testRun.averageTps'), actual: fmtCompact(v.rps), target: `≥ ${fmtCompact(s.min_tps)}`, ok: v.rps >= s.min_tps, severity: 'fail' })
  }
  const checks = v.checkPasses + v.checkFails
  if (checks > 0) {
    items.push({
      key: 'check',
      label: tx('testRun.checkPassRate'),
      actual: fmtPct(ratio(v.checkPasses, checks)),
      target: '100%',
      ok: v.checkFails === 0,
      severity: 'warn',
    })
  }
  const failed = items.some((i) => !i.ok && i.severity === 'fail')
  const warned = items.some((i) => !i.ok && i.severity === 'warn')
  return { level: failed ? 'fail' : warned ? 'warn' : items.length ? 'pass' : 'none', items, defaulted: !slo }
}

const sum = (n: number[]) => n.reduce((a, b) => a + b, 0)

export function reportVerdict(r: Report, c: TestConfig): Verdict {
  const checks = Object.values(r.checks)
  return computeVerdict(
    {
      requests: r.total.count,
      errors: r.total.errors,
      p95_ms: r.total.p95_ms,
      rps: r.rps,
      checkPasses: sum(checks.map((k) => k.passes)),
      checkFails: sum(checks.map((k) => k.fails)),
      iterations: r.iterations,
      scriptErrors: sum(Object.values(r.script_errors)),
      agents: c.agents,
      lostAgents: r.lost_agents?.length,
    },
    c.slo,
  )
}

/** Short verdict for the list of finished tests. null without a result. */
export function summaryVerdict(t: TestRunSummary): Verdict | null {
  const s = t.summary
  if (!s) return null
  return computeVerdict(
    {
      requests: s.requests,
      errors: s.errors,
      p95_ms: s.p95_ms,
      rps: s.rps,
      checkPasses: 0,
      checkFails: 0,
      iterations: s.iterations,
      scriptErrors: s.script_errors,
      agents: t.config.agents,
      lostAgents: s.lost_agents?.length,
    },
    t.config.slo,
  )
}

