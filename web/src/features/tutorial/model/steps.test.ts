import { describe, expect, it } from 'vitest'
import type { Report, TestConfig } from '@/shared/api'
import { onStepPage, readReport, SCRIPT_PATH, stepPath, testIdFromPath } from './steps'

const report = (count: number, errors: number) =>
  ({ rps: 4.8, total: { count, errors, mean_ms: 50, p95_ms: 76 } }) as unknown as Report
const config = { agents: 1, vusers_per_agent: 5, load_model: 'vusers' } as TestConfig

describe('tutorial steps', () => {
  it('stays on the step page when other query values change', () => {
    const start = stepPath('start', null, 'My first test')
    expect(onStepPage(start, '/tests/new', `?script=${encodeURIComponent(SCRIPT_PATH)}`)).toBe(true)
    expect(onStepPage(start, '/tests/new', '')).toBe(false)
    expect(onStepPage(start, '/tests', '')).toBe(false)
    expect(onStepPage(null, '/anything', '')).toBe(true)
  })

  it('takes a test id only from a test page', () => {
    expect(testIdFromPath('/tests/1712-3')).toBe('1712-3')
    expect(testIdFromPath('/tests/new')).toBeNull()
    expect(testIdFromPath('/tests')).toBeNull()
    expect(testIdFromPath('/tests/1712-3/edit')).toBeNull()
  })

  it('explains the result with the numbers of the report', () => {
    const r = readReport(report(145, 0), config)
    expect(r.outcome).toBe('good')
    expect(r.expected).toBeCloseTo(4.76, 2)
    expect(readReport(report(145, 3), config).outcome).toBe('some-errors')
    expect(readReport(report(145, 145), config).outcome).toBe('all-failed')
    expect(readReport(report(0, 0), config).outcome).toBe('all-failed')
    expect(readReport(report(145, 0), { ...config, load_model: 'rate' }).expected).toBeNull()
  })
})
