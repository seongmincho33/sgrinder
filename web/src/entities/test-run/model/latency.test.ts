import { describe, expect, it } from 'vitest'
import type { Heatmap, PhaseReport } from '@/shared/api'
import { heatStep, latencyTicks, rowAt, slowCause, slowStretch } from './latency'

const report = (all: number[], slowest: number[], requests = 10): PhaseReport => {
  const group = (phase_ms: number[], requests: number) => ({ requests, from_ms: 0, mean_ms: phase_ms.reduce((a, b) => a + b, 0), phase_ms })
  return { connects: 0, phases: [], all: group(all, 1000), slowest: group(slowest, requests) }
}

describe('slowCause', () => {
  it('names the step that grew most, not the longest one', () => {
    const c = slowCause(report([0, 1, 0, 50, 0], [0, 101, 0, 60, 0]))!
    expect(c.phase).toBe('tcp')
    expect(c.extraMs).toBe(110)
    expect(c.share).toBeCloseTo(100 / 110)
  })
  it('says nothing when the slowest are not slower', () => {
    expect(slowCause(report([0, 0, 0, 50, 0], [0, 0, 0, 52, 0]))).toBeNull()
    expect(slowCause(report([0, 0, 0, 50, 0], [0, 0, 0, 90, 0], 1000))).toBeNull()
  })
})

describe('slowStretch', () => {
  // 100 columns of 1 s, 100 fast requests in each
  const map = (slow: (c: number) => number): Heatmap => ({
    until_secs: Array.from({ length: 100 }, (_, i) => i + 1),
    edges_ms: [1, 2, 100, 200],
    cells: Array.from({ length: 100 }, (_, c) => c).flatMap((c) => [[c, 0, 100], ...(slow(c) ? [[c, 2, slow(c)]] : [])] as Heatmap['cells']),
  })
  it('finds the stretch where they gathered', () => {
    const s = slowStretch(map((c) => (c >= 40 && c < 50 ? 12 : 0)))!
    expect(s.fromMs).toBe(100)
    expect(s.share).toBeCloseTo(120 / 10120)
    expect(s.between![1] - s.between![0]).toBe(5)
    expect(s.between![0]).toBeGreaterThanOrEqual(40)
    expect(s.between![1]).toBeLessThanOrEqual(50)
  })
  it('does not invent a stretch when they are spread evenly', () => {
    expect(slowStretch(map(() => 2))!.between).toBeNull()
  })
  it('stays silent with few requests or one common latency', () => {
    expect(slowStretch({ until_secs: [1], edges_ms: [1, 2, 3], cells: [[0, 0, 90], [0, 1, 1]] })).toBeNull()
    expect(slowStretch({ until_secs: [1], edges_ms: [1, 2], cells: [[0, 0, 9000]] })).toBeNull()
  })
})

it('colors from one request to the most', () => {
  expect([1, 10, 100, 1000].map((n) => heatStep(n, 1000))).toEqual([0, 2, 4, 5])
  expect(heatStep(1, 1)).toBe(5)
})

it('places latencies on the axis', () => {
  expect(rowAt([1, 2, 4, 8], 1)).toBe(0)
  expect(rowAt([1, 2, 4, 8], 3)).toBe(1.5)
  expect(rowAt([1, 2, 4, 8], 8)).toBe(3)
  expect(latencyTicks([1, 50, 100], 8)).toEqual([1, 2, 5, 10, 20, 50, 100])
  expect(latencyTicks([1, 50, 10000], 6)).toEqual([1, 10, 100, 1000, 10000])
})
