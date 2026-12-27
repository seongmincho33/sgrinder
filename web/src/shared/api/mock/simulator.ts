import type {
  ErrorSample,
  Heatmap,
  LatencySummary,
  LogEntry,
  MonitorSample,
  MonitorSeries,
  PhaseReport,
  Report,
  RequestTick,
  TestConfig,
  TestOptions,
  Tick,
} from '../types'
import { checkNames, parseDuration, requestNames } from './script'

/** Deterministic random numbers (fixed seed): the same seed gives the same charts. */
export function rng(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
}

interface Acc {
  count: number
  errors: number
  bytes: number
  latSum: number
  latSqSum: number
  ttfbSum: number
  min: number
  max: number
  peak: number
  p: Record<'p50' | 'p90' | 'p95' | 'p99', number>
  statuses: Record<string, number>
  error_kinds: Record<string, number>
}

const newAcc = (): Acc => ({
  count: 0,
  errors: 0,
  bytes: 0,
  latSum: 0,
  latSqSum: 0,
  ttfbSum: 0,
  min: Infinity,
  max: 0,
  peak: 0,
  p: { p50: 0, p90: 0, p95: 0, p99: 0 },
  statuses: {},
  error_kinds: {},
})

const GB = 1024 ** 3

/** Active vusers of one agent with ramp-up (t: seconds since that agent started) */
export function rampVusers(cfg: TestConfig, t: number): number {
  const max = cfg.vusers_per_agent
  if (t < 0) return 0
  const r = cfg.ramp_up
  if (!r.enabled) return max
  const sleep = parseDuration(r.initial_sleep) ?? 0
  const interval = Math.max(0.001, parseDuration(r.interval) ?? 1)
  if (t < sleep) return 0
  const steps = Math.floor((t - sleep) / interval)
  return Math.min(max, r.initial + r.step * steps)
}

/** Seconds between agents when they start one after another (safe distribution) */
export const SAFE_DISTRIBUTION_GAP = 2

/**
 * Simulator that imitates the engine. One step() is one sampling_interval.
 * It reproduces stepped ramp-up, latency that grows with load, occasional bursts of errors, ending by iterations,
 * resource use of agents and target servers, and the progress log.
 */
export class Simulator {
  readonly timeline: Tick[] = []
  readonly monitors: MonitorSeries[]
  readonly logs: LogEntry[] = []
  readonly options: TestOptions
  readonly config: TestConfig
  readonly startedAt: number
  private readonly rand: () => number
  private readonly names: string[]
  private readonly checks: string[]
  private readonly perName = new Map<string, Acc>()
  private readonly checkAcc = new Map<string, { passes: number; fails: number }>()
  private readonly scriptErrors = new Map<string, number>()
  private readonly total = newAcc()
  /** Requests by row (see HEAT_EDGES) of every interval */
  private readonly heat: { until: number; rows: number[] }[] = []
  private readonly duration: number
  private readonly sleep: number
  private readonly baseLatency: number
  private iterationsDone = 0
  private elapsed = 0
  private lastActive = 0
  private incident: { to: number; kind: string } | null = null
  private highErrorStreak = 0
  private dropped = 0
  private window: { requests: number; errors: number; p95: number }[] = []
  readonly errorSamples: ErrorSample[] = []
  abortReason: string | null = null
  stopping = false
  endReason: string | null = null
  /** Passes new log lines and monitor values to the outside (the mock API) */
  onLog?: (e: LogEntry) => void
  onMonitor?: (kind: 'agent' | 'target', name: string, s: MonitorSample) => void
  onSamples?: (s: ErrorSample[]) => void

  constructor(config: TestConfig, options: TestOptions, script: string, seed: number, startedAt: number) {
    this.config = config
    this.options = options
    this.startedAt = startedAt
    this.rand = rng(seed)
    this.names = requestNames(script)
    this.checks = checkNames(script)
    this.duration = parseDuration(options.duration) ?? 0
    this.sleep = [...script.matchAll(/sleep\(\s*([\d.]+)\s*\)/g)].reduce((a, m) => a + Number(m[1]), 0)
    const delay = [...script.matchAll(/delay_ms=(\d+)/g)].reduce((a, m) => a + Number(m[1]), 0)
    this.baseLatency = 2 + delay / Math.max(1, this.names.length) + this.rand() * 3
    for (const n of this.names) this.perName.set(n, newAcc())
    for (const c of this.checks) this.checkAcc.set(c, { passes: 0, fails: 0 })
    this.monitors = [
      ...Array.from({ length: config.agents }, (_, i) => ({ kind: 'agent' as const, name: `agent-${i + 1}`, samples: [] })),
      ...config.target_hosts.map((h) => ({ kind: 'target' as const, name: h.domain, samples: [] })),
    ]
  }

  /** Names the monitor series after the agents that were really assigned */
  setAgentNames(names: string[]) {
    this.monitors.filter((m) => m.kind === 'agent').forEach((m, i) => (m.name = names[i] ?? m.name))
    this.agentNames = names
  }
  private agentNames: string[] = []

  get done() {
    return this.endReason !== null
  }

  private log(level: LogEntry['level'], message: string, source = 'controller') {
    const e: LogEntry = { at_unix_ms: this.startedAt + this.elapsed * 1000, level, source, message }
    this.logs.push(e)
    this.onLog?.(e)
  }

  /** Log lines at the start */
  begin() {
    const c = this.config
    this.log('info', `Starting on ${c.agents} agent(s): ${this.monitors.filter((x) => x.kind === 'agent').map((x) => x.name).join(', ')} (${c.vusers_per_agent} vusers per agent)`)
    for (const m of this.monitors.filter((x) => x.kind === 'agent')) this.log('info', `${m.name} connected, script sent`, m.name)
    if (c.ramp_up.enabled)
      this.log('info', `Ramp-up: starts with ${c.ramp_up.initial}, adds ${c.ramp_up.step} every ${c.ramp_up.interval}`)
    if (c.ignore_samples > 0) this.log('info', `First ${c.ignore_samples} intervals left out of the stats`)
  }

  /** Advances by one sampling_interval. null when finished. */
  step(): Tick | null {
    if (this.done) return null
    const r = this.rand
    const dt = Math.max(1, this.config.sampling_interval)
    this.elapsed += dt
    const t = this.elapsed
    const o = this.options
    const c = this.config

    const perAgent = Array.from({ length: c.agents }, (_, i) =>
      this.stopping ? 0 : rampVusers(c, t - (c.safe_distribution ? i * SAFE_DISTRIBUTION_GAP : 0)),
    )
    const active = perAgent.reduce((a, b) => a + b, 0)
    const target = this.stopping ? 0 : c.agents * c.vusers_per_agent
    if (c.ramp_up.enabled && active !== this.lastActive && active > 0) this.log('info', `Active vusers: ${active}`)
    this.lastActive = active

    // Now and then the target server slows down or returns 5xx.
    if (!this.incident && t > 5 && r() < 0.015 * dt) {
      const kinds = ['http_5xx', 'timeout', 'connect']
      this.incident = { to: t + 3 + Math.floor(r() * 8), kind: kinds[Math.floor(r() * kinds.length)] }
      this.log('warn', `Errors rising: ${this.incident.kind}`)
    }
    const inIncident = this.incident && t <= this.incident.to
    if (this.incident && t > this.incident.to) {
      this.incident = null
      this.log('info', 'Error rate back to normal')
    }

    const pool = c.agents * c.vusers_per_agent
    const rateModel = c.load_model === 'rate' && !!c.rate
    const load = Math.min(3, (rateModel ? Math.min(pool, (c.rate ?? 0) * 0.05) : active) / 400)
    const wobble = 1 + 0.15 * Math.sin(t / 17) + (r() - 0.5) * 0.2
    const p50 = this.baseLatency * (1 + load * 0.6) * wobble * (inIncident ? 4 : 1)
    const p95 = p50 * (2.2 + r() * 0.6)
    const p99 = p95 * (1.6 + r() * 0.8)
    const iterSecs = (p50 * 1.2 * this.names.length) / 1000 + this.sleep
    let iters = Math.round((active / Math.max(iterSecs, 0.0002)) * dt * (0.97 + r() * 0.06))
    let dropped = 0
    let busy = active
    if (rateModel) {
      const rampSecs = c.ramp_up.enabled ? (parseDuration(o.ramp_up) ?? 0) : 0
      const want = (c.rate ?? 0) * (rampSecs > 0 ? Math.min(1, t / rampSecs) : 1) * dt
      const cap = this.stopping ? 0 : (pool / Math.max(iterSecs, 0.0002)) * dt
      iters = Math.round(Math.min(want, cap))
      dropped = this.stopping ? 0 : Math.max(0, Math.round(want - cap))
      busy = Math.min(pool, Math.round((iters / dt) * iterSecs))
      this.dropped += dropped
    }
    if (o.iterations !== null) iters = Math.max(0, Math.min(iters, o.iterations * c.agents * c.vusers_per_agent - this.iterationsDone))
    if (this.stopping) iters = 0
    this.iterationsDone += iters

    const requests = iters * this.names.length
    const errRate = inIncident ? 0.05 + r() * 0.3 : r() < 0.2 ? r() * 0.002 : 0
    const errors = Math.round(requests * errRate)
    const counted = t > c.ignore_samples * dt

    const per_request: Record<string, RequestTick> = {}
    let latWeighted = 0
    let ttfbWeighted = 0
    let bytes = 0
    this.names.forEach((n, i) => {
      const f = 0.7 + i * 0.25
      const cnt = iters
      const e = Math.round(errors / this.names.length)
      const mean = p50 * f * 1.15
      const ttfb = mean * (0.6 + r() * 0.15)
      const b = cnt * (300 + i * 700)
      per_request[n] = { requests: cnt, errors: e, mean_ms: round(mean), mttfb_ms: round(ttfb), bytes: b }
      latWeighted += mean * cnt
      ttfbWeighted += ttfb * cnt
      bytes += b
      if (!counted) return
      const a = this.perName.get(n)!
      this.add(a, cnt, e, b, mean, ttfb, p50 * f, p95 * f, p99 * f, dt)
    })
    if (counted) {
      this.add(this.total, requests, errors, bytes, requests ? latWeighted / requests : 0, requests ? ttfbWeighted / requests : 0, p50, p95, p99, dt)
    }

    let failedChecks = 0
    for (const acc of this.checkAcc.values()) {
      const f = Math.round(iters * errRate * (0.4 + r() * 0.3))
      if (counted) {
        acc.passes += iters - f
        acc.fails += f
      }
      failedChecks += f
    }
    const newScriptErrors: string[] = []
    if (t === 7 * dt && r() < 0.5) {
      const msg = "examples/basic.lua:22: attempt to index a nil value (local 'data')"
      newScriptErrors.push(msg)
      this.scriptErrors.set(msg, 3)
      this.log('error', msg, 'agent-1')
    }

    this.sampleMonitors(t, perAgent, requests / dt, bytes / dt)

    if (errors > 0) this.sampleErrors(t, errors, p95)

    const tick: Tick = {
      elapsed_secs: t,
      active_vusers: rateModel ? busy : active,
      target_vusers: target,
      dropped_iterations: dropped,
      requests,
      errors,
      rps: requests / dt,
      p50_ms: round(p50),
      p95_ms: round(p95),
      p99_ms: round(p99),
      failed_checks: failedChecks,
      new_script_errors: newScriptErrors,
      mean_ms: round(requests ? latWeighted / requests : 0),
      mttfb_ms: round(requests ? ttfbWeighted / requests : 0),
      bytes,
      per_request,
    }
    this.timeline.push(tick)
    this.heat.push({ until: t, rows: spread(requests, p50, p95, p99) })

    this.highErrorStreak = requests > 0 && errors / requests > 0.5 ? this.highErrorStreak + 1 : 0
    if (counted) {
      this.window.push({ requests, errors, p95 })
      if (this.window.length > 120) this.window.shift()
    }
    const breach = this.breach()
    if (this.stopping) {
      this.endReason = 'interrupted'
      this.log('info', 'Stopped by the user')
    } else if (breach) {
      this.endReason = 'slo_breach'
      this.abortReason = breach
      this.log('warn', `Stopping automatically because a goal was missed: ${breach}`)
    } else if (!c.ignore_too_many_errors && this.highErrorStreak >= 10) {
      this.endReason = 'too_many_errors'
      this.log('error', `Stopping because the error rate went over 50% (${this.total.errors} / ${this.total.count})`)
    } else if (o.iterations !== null && this.iterationsDone >= o.iterations * c.agents * c.vusers_per_agent) {
      this.endReason = 'iterations'
      this.log('info', 'All iterations finished')
    } else if (this.duration > 0 && t >= this.duration) {
      this.endReason = 'duration'
      this.log('info', 'The set time ran out')
    }
    if (this.endReason) this.log('info', `Finished: ${this.total.count} requests, ${this.total.errors} errors, ${this.elapsed.toFixed(1)} s`)
    return tick
  }

  /** Same rule as slo_breach in the controller: when the error rate or p95 of the last N seconds is over its goal */
  private breach(): string | null {
    const slo = this.config.slo
    if (!slo?.abort_on_breach) return null
    const n = Math.min(120, Math.max(3, slo.abort_window_secs ?? 10))
    if (this.window.length < n) return null
    const w = this.window.slice(-n)
    const req = w.reduce((a, x) => a + x.requests, 0)
    if (req < 20) return null
    const err = w.reduce((a, x) => a + x.errors, 0)
    const rate = (err * 100) / req
    if (slo.max_error_rate_pct != null && rate > slo.max_error_rate_pct)
      return `error rate over the last ${n} s was ${rate.toFixed(1)}%, goal is ${slo.max_error_rate_pct}% or less`
    const p95 = Math.max(...w.map((x) => x.p95))
    if (slo.max_p95_ms != null && p95 > slo.max_p95_ms) return `p95 over the last ${n} s was ${Math.round(p95)} ms, goal is ${slo.max_p95_ms} ms or less`
    return null
  }

  /** Keeps up to 5 failed requests per kind of error and 200 in total (the same limits as the engine) */
  private sampleErrors(t: number, errors: number, p95: number) {
    const kind = this.incident?.kind ?? 'http_4xx'
    const fresh: ErrorSample[] = []
    const n = Math.min(errors, 2)
    for (let i = 0; i < n; i++) {
      const name = this.names[Math.floor(this.rand() * this.names.length)]
      const status = kind === 'http_5xx' ? 503 : kind === 'http_4xx' ? 404 : 0
      const error = status ? `HTTP ${status}` : kind === 'timeout' ? 'timeout' : 'connection failed'
      const same = this.errorSamples.filter((x) => x.name === name && x.error === error).length
      if (same >= 5 || this.errorSamples.length >= 200) continue
      const isPost = /order|login/.test(name)
      const body =
        status === 503
          ? '{"error":"upstream_unavailable","message":"order-db connection pool exhausted (active=50/50)","trace_id":"' +
            Math.floor(this.rand() * 1e12).toString(16) + '"}'
          : status === 404
            ? '{"error":"not_found","message":"product 98431 does not exist"}'
            : ''
      fresh.push({
        at_unix_ms: this.startedAt + t * 1000,
        vu: 1 + Math.floor(this.rand() * Math.max(1, this.config.vusers_per_agent * this.config.agents)),
        name,
        method: isPost ? 'POST' : 'GET',
        url: `http://api.shop.local${isPost ? '/orders' : '/products/98431'}`,
        status,
        error,
        detail: status ? '' : kind === 'timeout' ? 'operation timed out after 30s' : 'tcp connect error: Connection refused (os error 111)',
        duration_ms: status ? p95 * (1 + this.rand()) : kind === 'timeout' ? 30_000 : 1.2,
        request_headers: [
          ['content-type', 'application/json'],
          ['authorization', '••••'],
        ],
        request_body: isPost ? '{"user":17,"items":[{"sku":"A-100","qty":2}]}' : '',
        request_bytes: isPost ? 45 : 0,
        response_headers: status ? [['content-type', 'application/json'], ['x-request-id', 'r-' + Math.floor(this.rand() * 1e6)]] : [],
        response_body: body,
        response_bytes: body.length,
      })
    }
    if (fresh.length) {
      this.errorSamples.push(...fresh)
      this.onSamples?.(fresh)
    }
  }

  private add(a: Acc, cnt: number, e: number, b: number, mean: number, ttfb: number, p50: number, p95: number, p99: number, dt: number) {
    const r = this.rand
    a.count += cnt
    a.errors += e
    a.bytes += b
    a.latSum += mean * cnt
    a.latSqSum += (mean * mean + (p95 - p50) ** 2 / 4) * cnt
    a.ttfbSum += ttfb * cnt
    a.peak = Math.max(a.peak, cnt / dt)
    if (cnt > 0) {
      a.min = Math.min(a.min, p50 * 0.3)
      a.max = Math.max(a.max, p99 * (1.5 + r()))
      for (const [k, v] of [['p50', p50], ['p90', p95 * 0.8], ['p95', p95], ['p99', p99]] as const) {
        a.p[k] = Math.max(a.p[k] * 0.98, v * (a.p[k] === 0 ? 1 : 0.9))
      }
    }
    a.statuses['200'] = (a.statuses['200'] ?? 0) + cnt - e
    if (e > 0 && this.incident) {
      const kind = this.incident.kind
      a.error_kinds[kind] = (a.error_kinds[kind] ?? 0) + e
      if (kind === 'http_5xx') a.statuses['503'] = (a.statuses['503'] ?? 0) + e
    } else if (e > 0) {
      a.error_kinds['http_4xx'] = (a.error_kinds['http_4xx'] ?? 0) + e
      a.statuses['404'] = (a.statuses['404'] ?? 0) + e
    }
  }

  private sampleMonitors(t: number, perAgent: number[], rps: number, bps: number) {
    const r = this.rand
    for (const m of this.monitors) {
      let s: MonitorSample
      if (m.kind === 'agent') {
        const i = this.agentNames.length ? this.agentNames.indexOf(m.name) : Number(m.name.split('-')[1]) - 1
        const share = perAgent[i] / Math.max(1, this.config.vusers_per_agent)
        s = {
          elapsed_secs: t,
          cpu_pct: clamp(4 + share * (25 + rps / Math.max(1, this.config.agents) / 2000) + r() * 4, 0, 100),
          mem_used_bytes: (0.3 + share * 0.8 + r() * 0.02) * GB,
          mem_total_bytes: 8 * GB,
          rx_bps: (bps / Math.max(1, this.config.agents)) * (0.95 + r() * 0.1),
          tx_bps: (rps / Math.max(1, this.config.agents)) * 180 * (0.95 + r() * 0.1),
        }
      } else {
        const n = this.config.target_hosts.length
        s = {
          elapsed_secs: t,
          cpu_pct: clamp(8 + (rps / n / 600) * (this.incident ? 1.6 : 1) + r() * 5, 0, 100),
          mem_used_bytes: (2.1 + Math.min(1.5, rps / n / 20000) + r() * 0.05) * GB,
          mem_total_bytes: 16 * GB,
          rx_bps: (rps / n) * 180 * (0.95 + r() * 0.1),
          tx_bps: (bps / n) * (0.95 + r() * 0.1),
          custom: [Math.round(20 + rps / n / 300 + r() * 5), Math.round(r() * 3)],
        }
      }
      m.samples.push(s)
      this.onMonitor?.(m.kind, m.name, s)
    }
  }

  report(): Report {
    const requests: Record<string, LatencySummary> = {}
    for (const [n, a] of this.perName) requests[n] = summarize(a)
    const secs = this.elapsed
    const countedSecs = Math.max(1, secs - this.config.ignore_samples * Math.max(1, this.config.sampling_interval))
    return {
      options: this.options,
      started_at_unix_ms: this.startedAt,
      duration_secs: secs,
      counted_secs: countedSecs,
      end_reason: this.endReason ?? 'interrupted',
      hard_stopped: this.endReason === 'interrupted' && this.rand() < 0.3,
      iterations: this.iterationsDone,
      rps: this.total.count / countedSecs,
      total: summarize(this.total),
      requests,
      checks: Object.fromEntries(this.checkAcc),
      script_errors: Object.fromEntries(this.scriptErrors),
      timeline: this.timeline,
      monitors: this.monitors,
      dropped_iterations: this.dropped,
      error_samples: this.errorSamples,
      abort_reason: this.abortReason,
      heatmap: heatmap(this.heat),
    }
  }
}

const round = (v: number) => Math.round(v * 1000) / 1000
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

function summarize(a: Acc): LatencySummary {
  for (const k of Object.keys(a.statuses)) if (a.statuses[k] <= 0) delete a.statuses[k]
  const mean = a.count ? a.latSum / a.count : 0
  return {
    count: a.count,
    errors: a.errors,
    bytes: a.bytes,
    mean_ms: round(mean),
    min_ms: a.count ? round(a.min) : 0,
    p50_ms: round(a.p.p50),
    p90_ms: round(a.p.p90),
    p95_ms: round(a.p.p95),
    p99_ms: round(a.p.p99),
    max_ms: round(a.max),
    stddev_ms: a.count ? round(Math.sqrt(Math.max(0, a.latSqSum / a.count - mean * mean))) : 0,
    mttfb_ms: a.count ? round(a.ttfbSum / a.count) : 0,
    peak_rps: round(a.peak),
    statuses: { ...a.statuses },
    error_kinds: { ...a.error_kinds },
    phases: a.count ? phases(a, mean) : null,
  }
}

/** Edges of the heatmap rows in ms, 4 per doubling like the engine's */
const HEAT_EDGES = Array.from({ length: 81 }, (_, i) => 0.064 * 2 ** Math.floor(i / 4) * (1 + (i % 4) / 4))

/** Splits requests into rows so that the percentiles come out right */
function spread(requests: number, p50: number, p95: number, p99: number): number[] {
  const points = [[p50 * 0.4, 0], [p50 * 0.8, 0.2], [p50, 0.5], [p95, 0.95], [p99, 0.99], [p99 * 1.8, 1]]
  const below = (ms: number) => {
    const i = points.findIndex(([v]) => ms < v)
    if (i < 0) return 1
    if (i === 0) return 0
    const [[v0, q0], [v1, q1]] = [points[i - 1], points[i]]
    return q0 + ((ms - v0) / (v1 - v0)) * (q1 - q0)
  }
  const upTo = HEAT_EDGES.map((e) => Math.round(requests * below(e)))
  return upTo.slice(1).map((n, i) => n - upTo[i])
}

function heatmap(samples: { until: number; rows: number[] }[]): Heatmap | null {
  const used = samples.flatMap((s) => s.rows.flatMap((n, r) => (n > 0 ? [r] : [])))
  if (!used.length) return null
  const low = used.reduce((a, b) => Math.min(a, b))
  const high = used.reduce((a, b) => Math.max(a, b))
  const map: Heatmap = { until_secs: [], edges_ms: HEAT_EDGES.slice(low, high + 2), cells: [] }
  const size = Math.ceil(samples.length / 240)
  for (let i = 0; i < samples.length; i += size) {
    const group = samples.slice(i, i + size)
    const col = map.until_secs.push(group[group.length - 1].until) - 1
    for (let r = low; r <= high; r++) {
      const n = group.reduce((a, s) => a + s.rows[r], 0)
      if (n > 0) map.cells.push([col, r - low, n])
    }
  }
  return map
}

/** Every vuser connects once; the slowest 1% wait for the server */
function phases(a: Acc, mean: number): PhaseReport {
  const connects = Math.min(a.count, Math.max(1, Math.round(a.count / 400)))
  const ttfb = a.ttfbSum / a.count
  const one = (phase: PhaseReport['phases'][number]['phase'], count: number, ms: number, tail: number) => ({
    phase,
    count,
    mean_ms: round(ms),
    p50_ms: round(ms * 0.8),
    p99_ms: round(ms * tail),
    max_ms: round(ms * tail * 1.6),
  })
  const share = connects / a.count
  const [dns, tcp] = [0.9, 0.5]
  const wait = ttfb - (dns + tcp) * share
  const group = (requests: number, from: number, phase_ms: number[]) => ({
    requests,
    from_ms: round(from),
    mean_ms: phase_ms.reduce((x, y) => x + y, 0),
    phase_ms,
  })
  const slow = a.p.p99 * 1.25
  return {
    connects,
    phases: [
      one('dns', connects, dns, 4),
      one('tcp', connects, tcp, 3),
      one('tls', 0, 0, 0),
      { ...one('wait', a.count, wait, 1), p50_ms: round(a.p.p50 * 0.7), p99_ms: round(a.p.p99 * 0.9), max_ms: round(a.max * 0.9) },
      one('receive', a.count, mean - ttfb, 5),
    ],
    all: group(a.count, 0, [dns * share, tcp * share, 0, wait, mean - ttfb]),
    slowest: group(Math.ceil(a.count / 100), a.p.p99, [dns * share, tcp * share, 0, slow * 0.9, slow * 0.1]),
  }
}
