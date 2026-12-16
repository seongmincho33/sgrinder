import type { LatencySummary, Report, TestOptions, Tick } from '../types'
import { checkNames, parseDuration, requestNames } from './script'

/** 결정적인 난수(시드 고정)라 같은 시드면 같은 그래프가 나옵니다. */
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
  min: number
  max: number
  p: Record<'p50' | 'p90' | 'p95' | 'p99', number>
  statuses: Record<string, number>
  error_kinds: Record<string, number>
}

const newAcc = (): Acc => ({
  count: 0,
  errors: 0,
  bytes: 0,
  latSum: 0,
  min: Infinity,
  max: 0,
  p: { p50: 0, p90: 0, p95: 0, p99: 0 },
  statuses: {},
  error_kinds: {},
})

/**
 * 엔진 동작을 흉내 내는 시뮬레이터. step() 한 번이 1초.
 * 램프업, 부하에 따른 지연 증가, 가끔 생기는 에러 폭주, 반복 횟수 종료를 재현합니다.
 */
export class Simulator {
  readonly timeline: Tick[] = []
  private readonly rand: () => number
  private readonly names: string[]
  private readonly checks: string[]
  private readonly perName = new Map<string, Acc>()
  private readonly checkAcc = new Map<string, { passes: number; fails: number }>()
  private readonly scriptErrors = new Map<string, number>()
  private readonly duration: number
  private readonly rampUp: number
  private readonly sleep: number
  private readonly baseLatency: number
  private iterationsDone = 0
  private elapsed = 0
  private incident: { from: number; to: number; kind: string } | null = null
  stopping = false
  endReason: string | null = null

  readonly options: TestOptions
  readonly startedAt: number

  constructor(options: TestOptions, script: string, seed: number, startedAt: number) {
    this.options = options
    this.startedAt = startedAt
    this.rand = rng(seed)
    this.names = requestNames(script)
    this.checks = checkNames(script)
    this.duration = parseDuration(options.duration) ?? 0
    this.rampUp = parseDuration(options.ramp_up) ?? 0
    this.sleep = [...script.matchAll(/sleep\(\s*([\d.]+)\s*\)/g)].reduce((a, m) => a + Number(m[1]), 0)
    const delay = [...script.matchAll(/delay_ms=(\d+)/g)].reduce((a, m) => a + Number(m[1]), 0)
    this.baseLatency = 2 + delay / Math.max(1, this.names.length) + this.rand() * 3
    for (const n of this.names) this.perName.set(n, newAcc())
    for (const c of this.checks) this.checkAcc.set(c, { passes: 0, fails: 0 })
  }

  get done() {
    return this.endReason !== null
  }

  /** 1초 진행. 끝났으면 null. */
  step(): Tick | null {
    if (this.done) return null
    const r = this.rand
    const t = ++this.elapsed
    const o = this.options

    const target = o.vusers
    const active = this.stopping
      ? 0
      : this.rampUp > 0
        ? Math.min(target, Math.ceil((target * t) / this.rampUp))
        : target

    // 가끔 대상 서버가 느려지거나 5xx 를 냅니다.
    if (!this.incident && t > 5 && r() < 0.015) {
      const kinds = ['http_5xx', 'timeout', 'connect']
      this.incident = { from: t, to: t + 3 + Math.floor(r() * 8), kind: kinds[Math.floor(r() * kinds.length)] }
    }
    const inIncident = this.incident && t <= this.incident.to
    if (this.incident && t > this.incident.to) this.incident = null

    const load = Math.min(3, active / 400)
    const wobble = 1 + 0.15 * Math.sin(t / 17) + (r() - 0.5) * 0.2
    const p50 = this.baseLatency * (1 + load * 0.6) * wobble * (inIncident ? 4 : 1)
    const p95 = p50 * (2.2 + r() * 0.6)
    const p99 = p95 * (1.6 + r() * 0.8)
    const iterSecs = (p50 * 1.2 * this.names.length) / 1000 + this.sleep
    let iters = Math.round((active / Math.max(iterSecs, 0.0002)) * (0.97 + r() * 0.06))
    if (o.iterations !== null) {
      iters = Math.min(iters, o.iterations * target - this.iterationsDone)
    }
    if (this.stopping) iters = 0
    this.iterationsDone += iters

    const requests = iters * this.names.length
    const errRate = inIncident ? 0.05 + r() * 0.3 : r() < 0.2 ? r() * 0.002 : 0
    const errors = Math.round(requests * errRate)

    // 요청 이름별 누적
    this.names.forEach((n, i) => {
      const a = this.perName.get(n)!
      const c = iters
      const e = Math.round(errors / this.names.length)
      const f = 0.7 + i * 0.25
      a.count += c
      a.errors += e
      a.bytes += c * (300 + i * 700)
      a.latSum += p50 * f * 1.15 * c
      if (c > 0) {
        a.min = Math.min(a.min, p50 * f * 0.3)
        a.max = Math.max(a.max, p99 * f * (1.5 + r()))
        for (const [k, v] of [['p50', p50], ['p90', p95 * 0.8], ['p95', p95], ['p99', p99]] as const) {
          a.p[k] = Math.max(a.p[k] * 0.98, v * f * (a.p[k] === 0 ? 1 : 0.9))
        }
      }
      a.statuses['200'] = (a.statuses['200'] ?? 0) + c - e
      if (e > 0 && this.incident) {
        const kind = this.incident.kind
        a.error_kinds[kind] = (a.error_kinds[kind] ?? 0) + e
        if (kind === 'http_5xx') a.statuses['503'] = (a.statuses['503'] ?? 0) + e
      } else if (e > 0) {
        a.error_kinds['http_4xx'] = (a.error_kinds['http_4xx'] ?? 0) + e
        a.statuses['404'] = (a.statuses['404'] ?? 0) + e
      }
    })
    let failedChecks = 0
    for (const acc of this.checkAcc.values()) {
      const f = Math.round(iters * errRate * (0.4 + r() * 0.3))
      acc.passes += iters - f
      acc.fails += f
      failedChecks += f
    }
    const newScriptErrors: string[] = []
    if (t === 7 && r() < 0.5) {
      const msg = "examples/basic.lua:22: attempt to index a nil value (local 'data')"
      newScriptErrors.push(msg)
      this.scriptErrors.set(msg, 3)
    }

    const tick: Tick = {
      elapsed_secs: t,
      active_vusers: active,
      target_vusers: this.stopping ? 0 : target,
      requests,
      errors,
      rps: requests,
      p50_ms: round(p50),
      p95_ms: round(p95),
      p99_ms: round(p99),
      failed_checks: failedChecks,
      new_script_errors: newScriptErrors,
    }
    this.timeline.push(tick)

    if (this.stopping) this.endReason = 'interrupted'
    else if (o.iterations !== null && this.iterationsDone >= o.iterations * target) this.endReason = 'iterations'
    else if (this.duration > 0 && t >= this.duration) this.endReason = 'duration'
    return tick
  }

  report(): Report {
    const requests: Record<string, LatencySummary> = {}
    for (const [n, a] of this.perName) requests[n] = summarize(a)
    const total = newAcc()
    for (const a of this.perName.values()) {
      total.count += a.count
      total.errors += a.errors
      total.bytes += a.bytes
      total.latSum += a.latSum
      total.min = Math.min(total.min, a.min)
      total.max = Math.max(total.max, a.max)
      for (const k of ['p50', 'p90', 'p95', 'p99'] as const) total.p[k] = Math.max(total.p[k], a.p[k])
      for (const [k, v] of Object.entries(a.statuses)) total.statuses[k] = (total.statuses[k] ?? 0) + v
      for (const [k, v] of Object.entries(a.error_kinds)) total.error_kinds[k] = (total.error_kinds[k] ?? 0) + v
    }
    const secs = this.timeline.length
    return {
      options: this.options,
      started_at_unix_ms: this.startedAt,
      duration_secs: secs,
      end_reason: this.endReason ?? 'interrupted',
      hard_stopped: this.endReason === 'interrupted' && this.rand() < 0.3,
      iterations: this.iterationsDone,
      rps: secs ? total.count / secs : 0,
      total: summarize(total),
      requests,
      checks: Object.fromEntries(this.checkAcc),
      script_errors: Object.fromEntries(this.scriptErrors),
      timeline: this.timeline,
    }
  }
}

const round = (v: number) => Math.round(v * 1000) / 1000

function summarize(a: Acc): LatencySummary {
  for (const k of Object.keys(a.statuses)) if (a.statuses[k] <= 0) delete a.statuses[k]
  return {
    count: a.count,
    errors: a.errors,
    bytes: a.bytes,
    mean_ms: a.count ? round(a.latSum / a.count) : 0,
    min_ms: a.count ? round(a.min) : 0,
    p50_ms: round(a.p.p50),
    p90_ms: round(a.p.p90),
    p95_ms: round(a.p.p95),
    p99_ms: round(a.p.p99),
    max_ms: round(a.max),
    statuses: { ...a.statuses },
    error_kinds: { ...a.error_kinds },
  }
}
