import { describe, expect, it } from 'vitest'
import { defaultTestConfig, type ErrorSample, type MonitorSeries, type Report, type TestConfig, type Tick } from '@/shared/api'
import { applyPatch, findInsights, nextTestHref, patchFromParams, slowedRequest, suggestNext, type Finding } from './insights'

const config = (p: Partial<TestConfig> = {}): TestConfig => ({ ...defaultTestConfig('a.lua'), vusers_per_agent: 50, duration: '2m', ...p })

const tick = (x: number, p: Partial<Tick> = {}): Tick => ({
  elapsed_secs: x, active_vusers: 50, target_vusers: 50, requests: 500, errors: 0, rps: 500, p50_ms: 40, p95_ms: 100 + (x % 5) * 4, p99_ms: 150,
  failed_checks: 0, new_script_errors: [], mean_ms: 50, mttfb_ms: 30, bytes: 0, per_request: {}, ...p,
})
const run = (n: number, f: (x: number) => Partial<Tick> = () => ({})) => Array.from({ length: n }, (_, i) => tick(i + 1, f(i + 1)))
const find = (ticks: Tick[], c = config(), more = {}) => findInsights({ ticks, config: c, ...more })
const between = (x: number, a: number, b: number) => x >= a && x <= b

describe('findInsights', () => {
  it('stays quiet on a steady run with normal jitter', () => {
    expect(find(run(120, (x) => ({ p95_ms: 100 + 30 * Math.sin(x), rps: 500 + 60 * Math.cos(x) })))).toEqual([])
  })
  it('ignores a spike of one or two intervals', () => {
    expect(find(run(60, (x) => (between(x, 30, 31) ? { p95_ms: 900 } : {})))).toEqual([])
  })
  it('groups a slow period with errors into one finding with measured values', () => {
    const [f, ...rest] = find(run(60, (x) => (between(x, 30, 36) ? { p95_ms: 400 + x, errors: 50 } : {})))
    expect(rest).toEqual([])
    expect(f).toMatchObject({ kind: 'incident', key: 'incident:30', from: 30, to: 36, ongoing: false, errors: { peak: 0.1, fromStart: false }, latency: { peak: 436 } })
    expect([100, 104, 108, 112, 116]).toContain((f as { latency: { base: number } }).latency.base)
  })
  it('keeps the same key while the run goes on', () => {
    const all = run(60, (x) => (x >= 30 ? { p95_ms: 500 } : {}))
    const keys = [33, 40, 60].map((n) => find(all.slice(0, n)).map((f) => f.key))
    expect(keys).toEqual([['incident:30'], ['incident:30'], ['incident:30']])
    expect(find(all)[0]).toMatchObject({ ongoing: true })
  })
  it('treats a return within ten seconds as the same problem', () => {
    expect(find(run(80, (x) => (between(x, 30, 34) || between(x, 40, 44) ? { errors: 100 } : {})))).toMatchObject([{ from: 30, to: 44 }])
  })
  it('reports errors from the first second', () => {
    expect(find(run(20, () => ({ errors: 500 })))).toMatchObject([{ from: 1, ongoing: true, errors: { peak: 1, fromStart: true } }])
  })
  it('accepts the error rate the goal allows', () => {
    const c = config()
    c.slo = { max_error_rate_pct: 10, max_p95_ms: null, min_tps: null }
    expect(find(run(60, (x) => (x > 30 ? { errors: 25 } : {})), c)).toEqual([])
  })
  it('does not judge p95 or TPS on a handful of requests', () => {
    expect(find(run(60, (x) => ({ requests: 8, rps: 8, p95_ms: x > 30 ? 900 : 50 })))).toEqual([])
  })
  it('does not call slower responses under more vusers an incident', () => {
    // TPS grows with the added vusers and responses get only slightly slower
    expect(find(run(100, (x) => ({ active_vusers: x * 5, rps: x * 50, requests: x * 50, p95_ms: 50 + x })))).toEqual([])
  })
  it('finds where TPS stops growing', () => {
    const f = find(run(100, (x) => ({ active_vusers: x * 5, rps: Math.min(1000, x * 25), requests: 500, p95_ms: Math.max(100, x * 2.5) })))
    expect(f).toHaveLength(1)
    expect(f[0]).toMatchObject({ kind: 'saturation', topVusers: 500 })
    const s = f[0] as Extract<Finding, { kind: 'saturation' }>
    expect(s.vusers).toBeGreaterThanOrEqual(185)
    expect(s.vusers).toBeLessThanOrEqual(205)
  })
  it('finds a slow drift under constant load', () => {
    expect(find(run(120, (x) => ({ p95_ms: 100 + x })))).toMatchObject([{ kind: 'drift' }])
  })
  it('ignores the wind-down after the set time and after a stop', () => {
    const falling = (from: number) => run(from + 8, (x) => (x > from ? { rps: 0, requests: 0 } : {}))
    expect(find(falling(60), config({ duration: '1m' }))).toEqual([])
    expect(find(falling(60), config(), { interrupted: true })).toEqual([])
    expect(find(falling(60))).toMatchObject([{ tps: { low: 0 } }])
  })
  it('collects evidence from the same moment', () => {
    const per = (a: number, b: number, e: number) => ({ list: { requests: 250, errors: 0, mean_ms: a, mttfb_ms: 1, bytes: 0 }, order: { requests: 250, errors: e, mean_ms: b, mttfb_ms: 1, bytes: 0 } })
    const ticks = run(60, (x) => (between(x, 30, 36) ? { p95_ms: 800, errors: 60, per_request: per(50, 600, 60) } : { per_request: per(40, 60, 0) }))
    const m = (kind: 'agent' | 'target', name: string, at: number): MonitorSeries => ({ kind, name, samples: [{ elapsed_secs: at, cpu_pct: 97, mem_used_bytes: 0, mem_total_bytes: 1, rx_bps: 0, tx_bps: 0 }] })
    const s = (at: number, error: string) => ({ at_unix_ms: 1_000_000 + at * 1000, error }) as ErrorSample
    const [f] = find(ticks, config(), {
      monitors: [m('agent', 'early', 10), m('target', 'db', 33)],
      errorSamples: [s(5, 'timeout'), s(32, 'HTTP 503'), s(33, 'HTTP 503'), s(33, 'check: ok')],
      startedAt: 1_000_000,
    })
    expect(f.evidence).toEqual({ agent: undefined, target: { name: 'db', cpu: 97 }, slowest: { name: 'order', base: 60, cur: 600 }, failing: { name: 'order', share: 1 }, errors: ['HTTP 503'] })
  })
  it('handles an eight hour run quickly', () => {
    const ticks = run(28_800)
    const t0 = performance.now()
    find(ticks, config({ duration: '9h' }))
    expect(performance.now() - t0).toBeLessThan(2000)
  })
})

const report = (p: Partial<Report> = {}): Report => ({ end_reason: 'duration', total: { count: 1000 }, monitors: [], requests: {}, ...p }) as Report
const next = (c: TestConfig, findings: Finding[] = [], p: { r?: Report; goalsMet?: boolean; worse?: boolean } = {}) =>
  suggestNext({ config: c, report: p.r ?? report(), findings, goalsMet: p.goalsMet ?? true, worse: p.worse ?? false })

describe('suggestNext', () => {
  const sat = { kind: 'saturation', vusers: 200 } as Finding
  it('picks one test that answers the open question', () => {
    expect(next(config())).toEqual({ reason: 'higher', patch: { vusers_per_agent: 100 } })
    expect(next(config({ load_model: 'rate', rate: 300 }))).toEqual({ reason: 'higher', patch: { rate: 600 } })
    expect(next(config({ duration: '30s' }))).toEqual({ reason: 'longer', patch: { duration: '3m' } })
    expect(next(config(), [], { goalsMet: false })).toEqual({ reason: 'lower', patch: { vusers_per_agent: 25 } })
    expect(next(config(), [], { worse: true })).toEqual({ reason: 'repeat', patch: {} })
    expect(next(config(), [{ kind: 'incident' } as Finding, sat])).toEqual({ reason: 'repeat', patch: {} })
    expect(next(config({ agents: 2 }), [sat])).toEqual({ reason: 'hold-limit', patch: { vusers_per_agent: 100, duration: '5m' } })
  })
  it('never raises the load after the user stopped the run or when it never got going', () => {
    expect(next(config(), [], { r: report({ end_reason: 'interrupted' }) })?.reason).toBe('repeat')
    expect(next(config(), [], { r: report({ end_reason: 'init_failed' }) })).toBeNull()
    expect(next(config(), [], { r: report({ script_errors: { boom: 1000 } }), goalsMet: false })).toBeNull()
    expect(next(config(), [], { r: report({ lost_agents: ['a1'] }), goalsMet: false })?.reason).toBe('repeat')
    expect(next(config(), [{ kind: 'incident', errors: { peak: 1, fromStart: true } } as Finding])?.patch).toEqual({ agents: 1, vusers_per_agent: 1, duration: '30s' })
  })
  it('adds agents first when the load side was the limit', () => {
    const cpu = { elapsed_secs: 1, cpu_pct: 99 } as MonitorSeries['samples'][number]
    expect(next(config(), [sat], { r: report({ monitors: [{ kind: 'agent', name: 'a', samples: [cpu, cpu, cpu] }] }) })).toEqual({ reason: 'more-agents', patch: { agents: 2, vusers_per_agent: 25 } })
  })
})

describe('next test link', () => {
  it('carries only the changed values and drops bad ones', () => {
    const p = { vusers_per_agent: 100, duration: '5m' }
    expect(nextTestHref('1-2', p)).toBe('/tests/new?from=1-2&vusers=100&duration=5m')
    expect(patchFromParams(new URLSearchParams('from=1&vusers=100&duration=5m'))).toEqual(p)
    expect(patchFromParams(new URLSearchParams('vusers=-3&agents=x&duration=soon&rate=1.5'))).toEqual({})
  })
  it('lowers the initial vusers with the total', () => {
    const c = config()
    c.ramp_up = { ...c.ramp_up, initial: 20 }
    expect(applyPatch(c, { vusers_per_agent: 1 }).ramp_up.initial).toBe(1)
  })
})

describe('slowedRequest', () => {
  it('names the request whose p95 grew most', () => {
    const r = (a: number, b: number) => report({ requests: { a: { count: 100, p95_ms: a }, b: { count: 100, p95_ms: b } } as unknown as Report['requests'] })
    expect(slowedRequest(r(100, 100), r(120, 180))).toEqual({ name: 'b', base: 100, cur: 180 })
    expect(slowedRequest(r(100, 100), r(103, 104))).toBeNull()
  })
})
