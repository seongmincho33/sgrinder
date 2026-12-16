import { describe, expect, it } from 'vitest'
import { computeVerdict } from './verdict'

const base = { requests: 10_000, errors: 0, p95_ms: 50, rps: 500, checkPasses: 0, checkFails: 0 }

describe('computeVerdict', () => {
  it('uses the default error-rate target when the test has none', () => {
    const v = computeVerdict({ ...base, errors: 104 }, undefined)
    expect(v.defaulted).toBe(true)
    expect(v.level).toBe('fail')
    expect(v.items[0]).toMatchObject({ key: 'error-rate', ok: false, target: '≤ 1%' })
  })

  it('passes when every target holds', () => {
    const v = computeVerdict(base, { max_error_rate_pct: 1, max_p95_ms: 100, min_tps: 400 })
    expect(v.level).toBe('pass')
    expect(v.items.map((i) => i.key)).toEqual(['error-rate', 'p95', 'tps'])
  })

  it('fails on p95 or tps and only warns on checks', () => {
    expect(computeVerdict({ ...base, p95_ms: 150 }, { max_error_rate_pct: null, max_p95_ms: 100, min_tps: null }).level).toBe('fail')
    expect(computeVerdict({ ...base, rps: 100 }, { max_error_rate_pct: null, max_p95_ms: null, min_tps: 400 }).level).toBe('fail')
    expect(computeVerdict({ ...base, checkPasses: 99, checkFails: 1 }, undefined).level).toBe('warn')
  })

  it('has nothing to judge before the first request', () => {
    expect(computeVerdict({ ...base, requests: 0 }, undefined).level).toBe('none')
  })
})
