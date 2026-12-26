import { describe, expect, it } from 'vitest'
import { defaultTestConfig, type Agent, type Report, type Tick } from '@/shared/api'
import { capacityWarnings } from './capacity'

const GB = 1024 ** 3
const agent = (p: Partial<Agent>): Agent => ({
  id: 'a1', name: 'agent-1', host: '', port: 0, region: 'r', version: '', state: 'ready', approved: true,
  cpu_pct: 3, mem_used_bytes: 1 * GB, mem_total_bytes: 4 * GB, rx_bps: 0, tx_bps: 0, test_id: null, ...p,
})

describe('capacityWarnings', () => {
  it('is quiet for a small test', () => {
    expect(capacityWarnings({ ...defaultTestConfig('x.lua'), vusers_per_agent: 100 }, [agent({})])).toEqual([])
  })
  it('warns about memory and busy agents', () => {
    const w = capacityWarnings({ ...defaultTestConfig('x.lua'), vusers_per_agent: 40_000 }, [agent({ cpu_pct: 70 })])
    expect(w.map((x) => x.tone)).toEqual(['critical', 'warning', 'warning'])
    expect(w[0].text).toMatch(/memory/i)
  })
  it('sizes the vuser pool for an arrival-rate test from the previous run', () => {
    const c = { ...defaultTestConfig('x.lua'), load_model: 'rate' as const, rate: 300, vusers_per_agent: 80 }
    const report = { timeline: [{ active_vusers: 50 } as Tick], iterations: 1000, duration_secs: 10, monitors: [] } as unknown as Report
    const w = capacityWarnings(c, [agent({})], { name: 'prev', config: c, report })
    // 0.5 s per iteration → needs 150 vusers, has only 80
    expect(w[0].tone).toBe('critical')
    expect(w[0].text).toMatch(/150 vusers/)
  })
})
