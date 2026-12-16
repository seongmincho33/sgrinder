import { useEffect, useState, useSyncExternalStore } from 'react'
import { api, type ConnectionState, type Report, type TestRun, type TestStatus, type Tick } from '@/shared/api'
import { createTickSeries, pushTick, type TickSeries } from './tick-series'

export interface LiveState {
  connection: ConnectionState
  status: TestStatus | null
  error: string | null
  test: TestRun | null
  latest: Tick | null
  totals: { requests: number; errors: number; failedChecks: number }
  /** 실행 중에 새로 나타난 스크립트 에러 (최근 것이 앞) */
  scriptErrors: { at: number; message: string }[]
  report: Report | null
  /** series.version 과 같은 값. 차트가 다시 그릴 신호. */
  version: number
}

const initial = (): LiveState => ({
  connection: 'connecting',
  status: null,
  error: null,
  test: null,
  latest: null,
  totals: { requests: 0, errors: 0, failedChecks: 0 },
  scriptErrors: [],
  report: null,
  version: 0,
})

/**
 * 테스트 하나의 실시간 스트림. 시계열은 변경 가능한 배열에 쌓고(복사 없음),
 * React 에는 작은 상태 객체만 알립니다.
 */
export class LiveTestStore {
  readonly series: TickSeries = createTickSeries()
  private state: LiveState = initial()
  private readonly listeners = new Set<() => void>()
  private sub: { close(): void } | null = null
  private pending = false
  readonly id: string

  constructor(id: string) {
    this.id = id
  }

  getState = () => this.state

  subscribe = (l: () => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  /** 여러 이벤트가 몰려와도 마이크로태스크당 한 번만 알림 */
  private set(patch: Partial<LiveState>) {
    this.state = { ...this.state, ...patch }
    if (this.pending) return
    this.pending = true
    queueMicrotask(() => {
      this.pending = false
      for (const l of this.listeners) l()
    })
  }

  private addTick(t: Tick, totals: LiveState['totals'], errs: LiveState['scriptErrors']) {
    pushTick(this.series, t)
    totals.requests += t.requests
    totals.errors += t.errors
    totals.failedChecks += t.failed_checks
    for (const m of t.new_script_errors) errs.unshift({ at: t.elapsed_secs, message: m })
  }

  start() {
    this.sub = api.subscribe(this.id, {
      onConnection: (connection) => this.set({ connection }),
      onEvent: (e) => {
        switch (e.type) {
          case 'snapshot': {
            this.series.reset()
            const totals = { requests: 0, errors: 0, failedChecks: 0 }
            const errs: LiveState['scriptErrors'] = []
            for (const t of e.timeline) this.addTick(t, totals, errs)
            this.set({
              test: e.test,
              status: e.test.status,
              error: e.test.error,
              report: e.test.report,
              latest: e.timeline.at(-1) ?? null,
              totals,
              scriptErrors: errs.slice(0, 50),
              version: this.series.version,
            })
            break
          }
          case 'tick': {
            const totals = { ...this.state.totals }
            const errs = [...this.state.scriptErrors]
            this.addTick(e.tick, totals, errs)
            this.set({ latest: e.tick, totals, scriptErrors: errs.slice(0, 50), version: this.series.version })
            break
          }
          case 'status':
            this.set({ status: e.status, error: e.error })
            break
          case 'report':
            this.set({ report: e.report })
            break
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
  if (store.id !== id) {
    const next = new LiveTestStore(id)
    setStore(next)
  }
  useEffect(() => {
    store.start()
    return () => store.stop()
  }, [store])
  const state = useSyncExternalStore(store.subscribe, store.getState)
  return { ...state, series: store.series }
}
