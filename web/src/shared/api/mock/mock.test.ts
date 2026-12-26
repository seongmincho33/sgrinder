import { describe, expect, it } from 'vitest'
import { createMockApi } from './index'
import { defaultTestConfig } from '../defaults'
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
    const config = {
      ...defaultTestConfig('examples/basic.lua'),
      agents: 2,
      vusers_per_agent: 10,
      duration: '10s',
      ramp_up: { enabled: true, initial: 2, step: 4, initial_sleep: '0s', interval: '1s' },
    }
    const t = await api.createTest({ name: 'x', description: '', tags: [], config, scheduled_at_unix_ms: null })
    expect(t.options.vusers).toBe(20)
    expect(t.options.ramp_up).toBe('2s')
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
    // Ramp-up: 2 agents × (2, 6, 10)
    expect(ticks.slice(0, 3).map((e) => e.type === 'tick' && e.tick.active_vusers)).toEqual([12, 20, 20])
    expect(events.some((e) => e.type === 'monitor')).toBe(true)
    expect(events.some((e) => e.type === 'log')).toBe(true)
    const report = events.at(-1)
    expect(report?.type === 'report' && report.report.end_reason).toBe('duration')
    const done = await api.getTest(t.id)
    expect(done.status).toBe('finished')
  })

  it('stops a running test as interrupted', async () => {
    const api = createMockApi({ tickMs: 5, seed: false })
    const config = { ...defaultTestConfig('examples/basic.lua'), duration: '1h' }
    const t = await api.createTest({ name: 'x', description: '', tags: [], config, scheduled_at_unix_ms: null })
    await new Promise((r) => setTimeout(r, 400))
    await api.stopTest(t.id)
    await new Promise((r) => setTimeout(r, 100))
    const done = await api.getTest(t.id)
    expect(done.status).toBe('stopped')
    expect(done.report?.end_reason).toBe('interrupted')
  })
})

describe('mock scheduling, agents and scripts', () => {
  it('cancels a scheduled test', async () => {
    const api = createMockApi({ tickMs: 5, seed: false })
    const config = defaultTestConfig('examples/basic.lua')
    const t = await api.createTest({ name: 's', description: '', tags: ['a'], config, scheduled_at_unix_ms: Date.now() + 60_000 })
    expect(t.status).toBe('scheduled')
    await api.stopTest(t.id)
    expect((await api.getTest(t.id)).status).toBe('canceled')
    const page = await api.listTests({ tag: 'a' })
    expect(page.total).toBe(1)
  })

  it('fails when not enough approved agents are free', async () => {
    const api = createMockApi({ tickMs: 5, seed: false })
    const config = { ...defaultTestConfig('examples/basic.lua'), agents: 9 }
    const t = await api.createTest({ name: 'x', description: '', tags: [], config, scheduled_at_unix_ms: null })
    expect((await api.getTest(t.id)).status).toBe('failed')
  })

  it('keeps script revisions', async () => {
    const api = createMockApi({ tickMs: 5, seed: false })
    const r = await api.saveScript('examples/basic.lua', BASIC_SCRIPT + '\n-- x', 'edit')
    expect(r).toBe(3)
    const revs = await api.listRevisions('examples/basic.lua')
    expect(revs.map((x) => x.revision)).toEqual([3, 2, 1])
    expect((await api.getScript('examples/basic.lua', 1)).content).toContain('sleep(0.2)')
    const v = await api.validateScript(BASIC_SCRIPT, [])
    expect(v.ok).toBe(true)
    expect(v.log.at(-1)).toContain('Validation passed')
  })
})
