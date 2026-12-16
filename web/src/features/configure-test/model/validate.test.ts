import { describe, expect, it } from 'vitest'
import { defaultTestConfig } from '@/shared/api'
import { validateConfig } from './validate'

describe('validateConfig', () => {
  const ok = { ...defaultTestConfig('a.lua'), duration: '10m' }
  it('accepts a sane config', () => {
    expect(validateConfig(ok, 3)).toEqual({})
  })
  it('flags each bad field', () => {
    const e = validateConfig(
      { ...ok, agents: 5, duration: 'soon', target_hosts: [{ domain: 'x', ip: 'not-an-ip' }], ramp_up: { ...ok.ramp_up, enabled: true, step: 0 } },
      3,
    )
    expect(Object.keys(e).sort()).toEqual(['agents', 'duration', 'hosts', 'rampStep'])
  })
})
