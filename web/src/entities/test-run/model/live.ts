import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  api,
  type ConnectionState,
  type LogEntry,
  type MonitorSeries,
  type ErrorSample,
  type Report,
  type TestRun,
  type TestStatus,
  type Tick,
} from '@/shared/api'
import {
  accumulate,
  emptyAccum,
  createTickSeries,
  pushRequestTicks,
  pushTick,
  type RequestAccum,
  type RequestSeries,
  type TickSeries,
} from './tick-series'

export interface LiveTotals {
  requests: number
  errors: number
  failedChecks: number
  latSum: number
  ttfbSum: number
  bytes: number
  peakRps: number
  /** Iterations that could not start in the arrival-rate model because no vuser was free */
  dropped: number
}

export interface LiveState {
  connection: ConnectionState
  status: TestStatus | null
  error: string | null
  test: TestRun | null
  latest: Tick | null
  totals: LiveTotals
  /** Totals by request name */
  accum: Record<string, RequestAccum>
  /** Script errors that first appeared during the run (newest first) */
  scriptErrors: { at: number; message: string }[]
  logs: LogEntry[]
  /** Samples of failed requests (with request and response bodies, oldest first) */
  errorSamples: ErrorSample[]
  monitors: MonitorSeries[]
  report: Report | null
  /** Goes up whenever the time series change. Tells the charts to redraw. */
  version: number
}

const emptyTotals = (): LiveTotals => ({ requests: 0, errors: 0, failedChecks: 0, latSum: 0, ttfbSum: 0, bytes: 0, peakRps: 0, dropped: 0 })

const initial = (): LiveState => ({
  connection: 'connecting',
  status: null,
  error: null,
  test: null,
  latest: null,
  totals: emptyTotals(),
  accum: {},
  scriptErrors: [],
  logs: [],
  errorSamples: [],
  monitors: [],
  report: null,
  version: 0,
})

/**
 * Live stream of one test. Time series are appended to mutable arrays (no copying),
 * and React is told only about a small state object. However many events arrive, it is notified once per microtask.
 */
export class LiveTestStore {
  readonly series: TickSeries = createTickSeries()
  /** Interval values as received (used to find anomalies) */
  readonly ticks: Tick[] = []
  readonly perRequest = new Map<string, RequestSeries>()
  private state: LiveState = initial()
  private readonly listeners = new Set<() => void>()
  private sub: { close(): void } | null = null
  private pending = false
  private draft: LiveState | null = null
  readonly id: string

  constructor(id: string) {
    this.id = id
  }

  getState = () => this.state

  subscribe = (l: () => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  /** Editable copy for the current microtask */
  private edit(): LiveState {
    if (!this.draft) {
      const s = this.state
      this.draft = {
        ...s,
        totals: { ...s.totals },
        accum: { ...s.accum },
        scriptErrors: [...s.scriptErrors],
        logs: [...s.logs],
        monitors: s.monitors.map((m) => ({ ...m, samples: m.samples })),
      }
    }
    if (!this.pending) {
      this.pending = true
      queueMicrotask(() => {
        this.pending = false
        if (this.draft) this.state = this.draft
        this.draft = null
        for (const l of this.listeners) l()
      })
    }
    return this.draft
  }

  private addTick(d: LiveState, t: Tick) {
    const prev = this.series.length ? this.series.x[this.series.length - 1] : 0
    const dt = Math.max(1, t.elapsed_secs - prev)
    pushTick(this.series, t)
    this.ticks.push(t)
    pushRequestTicks(this.perRequest, t, dt)
    // Replace the totals by request name with a new object so that React sees the change
    const acc = { ...d.accum }
    for (const k of Object.keys(t.per_request ?? {})) acc[k] = acc[k] ? { ...acc[k] } : emptyAccum()
    accumulate(acc, t, dt)
    d.accum = acc
    const tt = d.totals
    tt.requests += t.requests
    tt.errors += t.errors
    tt.failedChecks += t.failed_checks
    tt.latSum += (t.mean_ms ?? 0) * t.requests
    tt.ttfbSum += (t.mttfb_ms ?? 0) * t.requests
    tt.bytes += t.bytes ?? 0
    tt.peakRps = Math.max(tt.peakRps, t.rps)
    tt.dropped += t.dropped_iterations ?? 0
    for (const m of t.new_script_errors) d.scriptErrors.unshift({ at: t.elapsed_secs, message: m })
    d.scriptErrors.length = Math.min(d.scriptErrors.length, 50)
    d.latest = t
    d.version = this.series.version
  }

  start() {
    this.sub = api.subscribe(this.id, {
      onConnection: (connection) => (this.edit().connection = connection),
      onEvent: (e) => {
        const d = this.edit()
        switch (e.type) {
          case 'snapshot': {
            this.series.reset()
            this.ticks.length = 0
            this.perRequest.clear()
            Object.assign(d, {
              ...initial(),
              connection: d.connection,
              test: e.test,
              status: e.test.status,
              error: e.test.error,
              report: e.test.report,
              logs: e.test.logs,
              monitors: e.monitors,
              errorSamples: e.error_samples ?? e.test.report?.error_samples ?? [],
            })
            for (const t of e.timeline) this.addTick(d, t)
            d.version = this.series.version
            break
          }
          case 'error_samples':
            d.errorSamples = [...d.errorSamples, ...e.samples].slice(-200)
            break
          case 'tick':
            this.addTick(d, e.tick)
            break
          case 'status':
            d.status = e.status
            d.error = e.error
            break
          case 'report':
            d.report = e.report
            if (e.report.error_samples?.length) d.errorSamples = e.report.error_samples
            break
          case 'log':
            d.logs.push(e.entry)
            break
          case 'monitor': {
            const i = d.monitors.findIndex((m) => m.kind === e.kind && m.name === e.name)
            const prev = i >= 0 ? d.monitors[i].samples : []
            const next = { kind: e.kind, name: e.name, samples: [...prev, e.sample] }
            if (i >= 0) d.monitors[i] = next
            else d.monitors.push(next)
            break
          }
        }
      },
    })
  }

  stop() {
    this.sub?.close()
    this.sub = null
  }
}

export function useLiveTest(id: string) {
  const [store, setStore] = useState(() => new LiveTestStore(id))
  if (store.id !== id) setStore(new LiveTestStore(id))
  useEffect(() => {
    store.start()
    return () => store.stop()
  }, [store])
  const state = useSyncExternalStore(store.subscribe, store.getState)
  return { ...state, series: store.series, perRequest: store.perRequest, ticks: store.ticks }
}
