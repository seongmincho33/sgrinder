import { describe, expect, it } from 'vitest'
import { TimeSeries } from './time-series'

describe('TimeSeries', () => {
  it('appends in place without copying arrays', () => {
    const s = new TimeSeries(['a', 'b'] as const)
    const view = s.aligned(['b'])
    s.push(1, { a: 1, b: 10 })
    s.push(2, { a: 2, b: 20 })
    expect(view).toEqual([[1, 2], [10, 20]])
    expect(s.version).toBe(2)
  })

  it('overwrites a repeated x instead of duplicating it', () => {
    const s = new TimeSeries(['a'] as const)
    s.push(1, { a: 1 })
    s.push(2, { a: 2 })
    s.push(2, { a: 5 })
    expect(s.x).toEqual([1, 2])
    expect(s.cols.a).toEqual([1, 5])
  })

  it('reset keeps the same array identities', () => {
    const s = new TimeSeries(['a'] as const)
    const view = s.aligned(['a'])
    s.push(1, { a: 1 })
    s.reset()
    s.push(3, { a: 3 })
    expect(view).toEqual([[3], [3]])
  })
})
