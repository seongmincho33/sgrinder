import { ApiError, type LiveHandlers, type SgrinderApi } from '../client'
import type { LiveEvent, TestOptions, TestRun, TestRunSummary, TestStatus } from '../types'
import { BASIC_SCRIPT, MAX_RPS_SCRIPT } from './examples'
import { applyOverrides, checkScript } from './script'
import { Simulator } from './simulator'

interface Entry {
  run: TestRun
  sim: Simulator
  listeners: Set<LiveHandlers>
  timer?: ReturnType<typeof setInterval>
}

const delay = (ms = 120) => new Promise((r) => setTimeout(r, ms))
const clone = <T>(v: T): T => structuredClone(v)

/**
 * 브라우저 안에서 도는 가짜 엔진. 실제 서버와 같은 계약(SgrinderApi)을 지키므로
 * 화면 코드는 어느 쪽에 붙었는지 모릅니다. tickMs 를 줄이면 빨리 감기처럼 돌아갑니다.
 */
export function createMockApi(opts: { tickMs?: number; seed?: boolean } = {}): SgrinderApi {
  const tickMs = opts.tickMs ?? 1000
  const tests = new Map<string, Entry>()
  let seq = 0

  const emit = (e: Entry, ev: LiveEvent) => {
    for (const l of e.listeners) l.onEvent(clone(ev))
  }
  const setStatus = (e: Entry, status: TestStatus, error: string | null = null) => {
    e.run.status = status
    e.run.error = error
    emit(e, { type: 'status', status, error })
  }
  const finish = (e: Entry) => {
    clearInterval(e.timer)
    e.run.report = e.sim.report()
    setStatus(e, e.sim.endReason === 'interrupted' ? 'stopped' : 'finished')
    emit(e, { type: 'report', report: e.run.report })
  }

  const add = (
    name: string,
    script: string,
    createdAt: number,
    live: boolean,
    seedTicks = 0,
    failed?: string,
    options?: TestOptions,
  ) => {
    const id = `t${String(++seq).padStart(4, '0')}`
    const chk = checkScript(script)
    if (!chk.ok) throw new ApiError(400, chk.error)
    const o = options ?? chk.options
    const sim = new Simulator(o, script, seq * 7919, createdAt)
    const e: Entry = {
      run: { id, name, status: 'queued', created_at_unix_ms: createdAt, script, options: o, report: null, error: null },
      sim,
      listeners: new Set(),
    }
    tests.set(id, e)
    if (failed) {
      e.run.status = 'failed'
      e.run.error = failed
    } else if (!live) {
      for (let i = 0; i < seedTicks && !sim.done; i++) sim.step()
      if (!sim.done) sim.stopping = true
      sim.step()
      e.run.report = sim.report()
      e.run.status = sim.endReason === 'interrupted' ? 'stopped' : 'finished'
    }
    return e
  }

  const start = (e: Entry) => {
    setTimeout(() => {
      if (e.run.status !== 'queued') return
      setStatus(e, 'running')
      e.timer = setInterval(() => {
        const tick = e.sim.step()
        if (tick) emit(e, { type: 'tick', tick })
        if (e.sim.done) finish(e)
      }, tickMs)
    }, 300)
  }

  if (opts.seed !== false) {
    const now = Date.now()
    add('장시간 안정성 (1시간)', BASIC_SCRIPT.replace('"30s"', '"1h"').replace('vusers = 50', 'vusers = 300'), now - 86_400_000, false, 3600)
    add('최대 처리량', MAX_RPS_SCRIPT, now - 7_200_000, false, 60)
    add('로그인 시나리오', BASIC_SCRIPT, now - 3_600_000, false, 0, "examples/login.lua:12: attempt to call a nil value (global 'htpp')")
    add('주문 API 스모크', BASIC_SCRIPT, now - 1_800_000, false, 30)
  }

  const get = (id: string) => {
    const e = tests.get(id)
    if (!e) throw new ApiError(404, `test ${id} not found`)
    return e
  }

  return {
    async listTests() {
      await delay()
      return [...tests.values()]
        .map(({ run }): TestRunSummary => ({
          id: run.id,
          name: run.name,
          status: run.status,
          created_at_unix_ms: run.created_at_unix_ms,
          options: run.options,
          summary: run.report && {
            duration_secs: run.report.duration_secs,
            rps: run.report.rps,
            requests: run.report.total.count,
            errors: run.report.total.errors,
            p95_ms: run.report.total.p95_ms,
            p99_ms: run.report.total.p99_ms,
          },
        }))
        .sort((a, b) => b.created_at_unix_ms - a.created_at_unix_ms)
    },
    async getTest(id) {
      await delay()
      return clone(get(id).run)
    },
    async createTest(req) {
      await delay()
      const chk = checkScript(req.script)
      if (!chk.ok) throw new ApiError(400, chk.error)
      const merged = applyOverrides(chk.options, req.overrides)
      if (!merged.ok) throw new ApiError(400, merged.error)
      const e = add(req.name || 'untitled', req.script, Date.now(), true, 0, undefined, merged.options)
      start(e)
      return clone(e.run)
    },
    async stopTest(id) {
      await delay()
      const e = get(id)
      if (e.run.status === 'queued') {
        e.sim.stopping = true
        e.sim.endReason = 'interrupted'
        finish(e)
      } else if (e.run.status === 'running') {
        e.sim.stopping = true
        setStatus(e, 'stopping')
      }
    },
    async checkScript(script) {
      await delay(200)
      return checkScript(script)
    },
    subscribe(id, h) {
      let closed = false
      h.onConnection?.('connecting')
      setTimeout(() => {
        if (closed) return
        const e = tests.get(id)
        if (!e) {
          h.onConnection?.('closed')
          return
        }
        h.onConnection?.('open')
        h.onEvent(clone({ type: 'snapshot', test: e.run, timeline: e.sim.timeline }))
        e.listeners.add(h)
      }, 50)
      return {
        close() {
          closed = true
          tests.get(id)?.listeners.delete(h)
        },
      }
    },
  }
}
