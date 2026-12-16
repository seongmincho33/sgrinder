import { describe, expect, it } from 'vitest'
import { createMockApi } from './index'
import { checkScript, parseDuration } from './script'
import { BASIC_SCRIPT } from './examples'
import type { LiveEvent } from '../types'

describe('mock script check', () => {
  it('reads options from the script', () => {
    const r = checkScript(BASIC_SCRIPT)
    expect(r.ok && r.options).toMatchObject({ vusers: 50, duration: '30s', ramp_up: '5s' })
  })
  it('mirrors engine validation', () => {
    expect(checkScript('options = { vusers = 1 }\n')).toMatchObject({ ok: false })
    const r = checkScript('options = {\n  duration = "5s",\n  ramp_up = "10s",\n}\nfunction run(vu) end')
    expect(r.ok).toBe(false)
  })
  it('parses durations', () => {
    expect(parseDuration('1m 30s')).toBe(90)
    expect(parseDuration('2')).toBe(2)
    expect(parseDuration('abc')).toBeNull()
  })
})

describe('mock api', () => {
  it('runs a test to completion and streams snapshot, ticks, status and report', async () => {
    const api = createMockApi({ tickMs: 5, seed: false })
    const t = await api.createTest({ name: 'x', script: BASIC_SCRIPT, overrides: { duration: '10s', ramp_up: '2s', vusers: 20 } })
    expect(t.options.vusers).toBe(20)
    const events: LiveEvent[] = []
    await new Promise<void>((resolve) => {
      const sub = api.subscribe(t.id, {
        onEvent: (e) => {
          events.push(e)
          if (e.type === 'report') {
            sub.close()
            resolve()
          }
        },
      })
    })
    expect(events[0].type).toBe('snapshot')
    const ticks = events.filter((e) => e.type === 'tick')
    expect(ticks).toHaveLength(10)
    const report = events.at(-1)
    expect(report?.type === 'report' && report.report.end_reason).toBe('duration')
    const done = await api.getTest(t.id)
    expect(done.status).toBe('finished')
  })

  it('stops a running test as interrupted', async () => {
    const api = createMockApi({ tickMs: 5, seed: false })
    const t = await api.createTest({ name: 'x', script: BASIC_SCRIPT, overrides: { duration: '1h' } })
    await new Promise((r) => setTimeout(r, 400))
    await api.stopTest(t.id)
    await new Promise((r) => setTimeout(r, 100))
    const done = await api.getTest(t.id)
    expect(done.status).toBe('stopped')
    expect(done.report?.end_reason).toBe('interrupted')
  })
})
