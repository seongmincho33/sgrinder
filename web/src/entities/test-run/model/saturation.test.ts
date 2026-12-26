import { describe, expect, it } from 'vitest'
import { agentSaturation, iterationSecs } from './saturation'
import type { MonitorSample, Report, Tick } from '@/shared/api'

const s = (cpu: number): MonitorSample => ({ elapsed_secs: 0, cpu_pct: cpu, mem_used_bytes: 0, mem_total_bytes: 1, rx_bps: 0, tx_bps: 0 })

describe('agentSaturation', () => {
  it('reports only agents that stayed saturated', () => {
    const r = agentSaturation([
      { kind: 'agent', name: 'a', samples: [s(95), s(97), s(92), s(40)] },
      { kind: 'agent', name: 'b', samples: [s(99), s(30)] },
      { kind: 'target', name: 't', samples: [s(99), s(99), s(99)] },
    ])
    expect(r).toEqual([{ name: 'a', peakCpu: 97, samplesOver: 3 }])
  })
})

describe('iterationSecs', () => {
  it('uses Little\'s law', () => {
    const tick = { active_vusers: 50 } as Tick
    const r = { timeline: [tick, tick], iterations: 1000, duration_secs: 10 } as unknown as Report
    // 100 iterations/s, 50 vusers on average → 0.5 s per iteration
    expect(iterationSecs(r)).toBeCloseTo(0.5)
  })
})
