import { describe, expect, it } from 'vitest'
import { fmtClock, fmtCompact, fmtMs, fmtPct } from './format'

describe('format', () => {
  it('formats durations as a clock', () => {
    expect(fmtClock(5)).toBe('0:05')
    expect(fmtClock(65)).toBe('1:05')
    expect(fmtClock(3723)).toBe('1:02:03')
  })
  it('formats latency with sensible precision', () => {
    expect(fmtMs(1.234)).toBe('1.23 ms')
    expect(fmtMs(250)).toBe('250 ms')
    expect(fmtMs(12_345)).toBe('12.35 s')
  })
  it('formats large counts compactly', () => {
    expect(fmtCompact(950)).toBe('950')
    expect(fmtCompact(48_000)).toBe('48K')
    expect(fmtCompact(1_234_567)).toBe('1.23M')
  })
  it('never rounds a non-zero error rate to 0%', () => {
    expect(fmtPct(0)).toBe('0%')
    expect(fmtPct(0.00001)).toBe('<0.01%')
    expect(fmtPct(0.0123)).toBe('1.23%')
  })
})
