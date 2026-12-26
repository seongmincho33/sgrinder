import { describe, expect, it } from 'vitest'
import type { Tick } from '@/shared/api'
import { alignTimelines, compareHeadline, compareKpis, type RunKpis } from './compare'

const k = (p: Partial<RunKpis>): RunKpis => ({
  id: 'a', name: 'a', at: 0, rps: 100, peak_rps: 120, mean_ms: 50, p95_ms: 100, p99_ms: 200, error_pct: 0, requests: 1000, vusers: 10, baseline: false, shape: 's', ...p,
})

describe('compare', () => {
  it('treats small changes as noise', () => {
    const d = compareKpis(k({}), k({ rps: 103, p95_ms: 96 }))
    expect(d.find((x) => x.key === 'rps')!.verdict).toBe('same')
    expect(compareHeadline(d).tone).toBeUndefined()
  })
  it('flags slower p95 and more errors as worse', () => {
    const d = compareKpis(k({}), k({ p95_ms: 130, error_pct: 1.5 }))
    expect(d.find((x) => x.key === 'p95_ms')).toMatchObject({ verdict: 'worse', pct: 30 })
    const h = compareHeadline(d)
    expect(h.tone).toBe('critical')
    expect(h.text).toContain('p95 30% slower')
    expect(h.text).toContain('error rate 1.50 pp higher')
  })
  it('higher TPS is better', () => {
    const d = compareKpis(k({}), k({ rps: 150 }))
    expect(d.find((x) => x.key === 'rps')!.verdict).toBe('better')
    expect(compareHeadline(d)).toMatchObject({ tone: 'good' })
  })
})

describe('alignTimelines', () => {
  it('merges x and leaves gaps as null', () => {
    const t = (x: number, rps: number) => ({ elapsed_secs: x, rps }) as Tick
    expect(alignTimelines([[t(1, 10), t(2, 20)], [t(2, 5), t(4, 7)]], (x) => x.rps)).toEqual([
      [1, 2, 4],
      [10, 20, null],
      [null, 5, 7],
    ])
  })
})
