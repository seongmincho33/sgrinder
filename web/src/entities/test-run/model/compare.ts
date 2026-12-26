import type { Report, Tick, TestConfig, TestRun, TestRunSummary } from '@/shared/api'
import { tx } from '@/shared/i18n'

/** Key figures of one run, for comparison */
export interface RunKpis {
  id: string
  name: string
  at: number
  rps: number
  peak_rps: number
  mean_ms: number
  p95_ms: number
  p99_ms: number
  error_pct: number
  requests: number
  vusers: number
  baseline: boolean
  /** Shape of the load (model, size, time). If it differs, the figures are hard to compare directly */
  shape: string
}

/** "50 vusers · 30s" / "300 per second · 2m" */
export function loadShape(c: TestConfig): string {
  const load = c.load_model === 'rate' ? tx('common.iterationsS', { rate: c.rate ?? 0 }) : tx('common.nVusers', { n: c.agents * c.vusers_per_agent })
  return `${load} · ${c.threshold === 'duration' ? c.duration : tx('testRun.nIterations', { n: c.iterations ?? 0 })}`
}

export function kpisFromReport(t: TestRun, r: Report): RunKpis {
  const tot = r.total
  return {
    id: t.id,
    name: t.name,
    at: r.started_at_unix_ms,
    rps: r.rps,
    peak_rps: tot.peak_rps,
    mean_ms: tot.mean_ms,
    p95_ms: tot.p95_ms,
    p99_ms: tot.p99_ms,
    error_pct: tot.count ? (tot.errors * 100) / tot.count : 0,
    requests: tot.count,
    vusers: t.config.agents * t.config.vusers_per_agent,
    baseline: !!t.baseline,
    shape: loadShape(t.config),
  }
}

export function kpisFromSummary(t: TestRunSummary): RunKpis | null {
  const s = t.summary
  if (!s) return null
  return {
    id: t.id,
    name: t.name,
    at: t.started_at_unix_ms ?? t.created_at_unix_ms,
    rps: s.rps,
    peak_rps: s.peak_rps,
    mean_ms: s.mean_ms,
    p95_ms: s.p95_ms,
    p99_ms: s.p99_ms,
    error_pct: s.requests ? (s.errors * 100) / s.requests : 0,
    requests: s.requests,
    vusers: t.config.agents * t.config.vusers_per_agent,
    baseline: !!t.baseline,
    shape: loadShape(t.config),
  }
}

export type KpiKey = 'rps' | 'p95_ms' | 'p99_ms' | 'mean_ms' | 'error_pct' | 'peak_rps'

export const KPI_DEFS: { key: KpiKey; label: string; higherIsBetter: boolean; unit: 'ms' | 'rps' | 'pct' }[] = [
  { key: 'rps', label: tx('testRun.averageTps'), higherIsBetter: true, unit: 'rps' },
  { key: 'p95_ms', label: tx('testRun.p95ResponseTime'), higherIsBetter: false, unit: 'ms' },
  { key: 'p99_ms', label: tx('testRun.p99ResponseTime'), higherIsBetter: false, unit: 'ms' },
  { key: 'mean_ms', label: tx('testRun.averageResponseTime'), higherIsBetter: false, unit: 'ms' },
  { key: 'error_pct', label: tx('common.errorRate'), higherIsBetter: false, unit: 'pct' },
  { key: 'peak_rps', label: tx('common.peakTps'), higherIsBetter: true, unit: 'rps' },
]

/** Changes within this range count as measurement noise and are shown as "similar" */
export const NOISE_PCT = 5

export interface KpiDelta {
  key: KpiKey
  label: string
  base: number
  cur: number
  /** Change from the baseline in % (null if the baseline is 0) */
  pct: number | null
  /** better / worse / same */
  verdict: 'better' | 'worse' | 'same'
}

export function compareKpis(base: RunKpis, cur: RunKpis): KpiDelta[] {
  return KPI_DEFS.map((d) => {
    const b = base[d.key]
    const c = cur[d.key]
    // Judge the error rate by percentage points, so that 0% → 0.1% does not look like an infinite increase
    if (d.key === 'error_pct') {
      const diff = c - b
      const verdict = Math.abs(diff) < 0.1 ? 'same' : diff < 0 ? 'better' : 'worse'
      return { key: d.key, label: d.label, base: b, cur: c, pct: null, verdict }
    }
    const pct = b > 0 ? ((c - b) / b) * 100 : null
    const verdict: KpiDelta['verdict'] =
      pct === null || Math.abs(pct) < NOISE_PCT ? 'same' : (pct > 0) === d.higherIsBetter ? 'better' : 'worse'
    return { key: d.key, label: d.label, base: b, cur: c, pct, verdict }
  })
}

/** One-line summary: "p95 23% slower than the baseline, TPS similar" */
export function compareHeadline(deltas: KpiDelta[]): { tone: 'good' | 'critical' | undefined; text: string } {
  const main = deltas.filter((d) => d.key === 'rps' || d.key === 'p95_ms' || d.key === 'error_pct')
  const worse = main.filter((d) => d.verdict === 'worse')
  const better = main.filter((d) => d.verdict === 'better')
  const word = (d: KpiDelta) => {
    if (d.key === 'error_pct') return tx('testRun.errorRatePp', { delta: (d.cur - d.base).toFixed(2), verdict: d.verdict === 'worse' ? tx('testRun.higher') : tx('testRun.lower') })
    const pct = Math.abs(d.pct ?? 0).toFixed(0)
    if (d.key === 'p95_ms') return `p95 ${pct}% ${d.verdict === 'worse' ? tx('testRun.slower') : tx('testRun.faster')}`
    return `TPS ${pct}% ${d.cur > d.base ? tx('testRun.higher') : tx('testRun.lower')}`
  }
  if (worse.length) return { tone: 'critical', text: tx('testRun.worseList', { list: worse.map(word).join(', ') }) }
  if (better.length) return { tone: 'good', text: tx('testRun.betterList', { list: better.map(word).join(', ') }) }
  return { tone: undefined, text: tx('testRun.keyMetricsAreAboutThe', { pct: NOISE_PCT }) }
}

/**
 * Merges the x values of several runs so that their timelines overlap by elapsed seconds.
 * A run without a value at that time gets null (the chart draws across the gap).
 */
export function alignTimelines(timelines: Tick[][], pick: (t: Tick) => number): (number | null)[][] {
  const xs = [...new Set(timelines.flatMap((tl) => tl.map((t) => Math.round(t.elapsed_secs))))].sort((a, b) => a - b)
  const index = new Map(xs.map((x, i) => [x, i]))
  const cols = timelines.map((tl) => {
    const col: (number | null)[] = xs.map(() => null)
    for (const t of tl) col[index.get(Math.round(t.elapsed_secs))!] = pick(t)
    return col
  })
  return [xs, ...cols]
}
