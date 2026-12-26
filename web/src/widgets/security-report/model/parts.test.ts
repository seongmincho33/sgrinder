import { describe, expect, it } from 'vitest'
import type { SecuritySite } from '@/shared/api'
import { partState } from './parts'

const site = (over: Partial<SecuritySite>): SecuritySite => ({
  origin: 'http://a.test', address: '10.0.1.7', place: 'private', error: null, findings: [], flaws: [],
  checked: { doors: true, encryption: true, web: true, version: true }, ...over,
})

describe('partState', () => {
  it('takes the most serious level of the findings of its part', () => {
    const s = site({ findings: [{ id: 'cookie_flags', level: 'check', detail: null }, { id: 'missing_headers', level: 'note', detail: null }] })
    expect(partState(s, 'web')).toEqual({ state: 'check', n: 2 })
    expect(partState(s, 'doors')).toEqual({ state: 'none' })
  })
  it('never says "nothing noticed" about a part that was not looked at', () => {
    const checked = { doors: false, encryption: false, web: false, version: false }
    for (const p of ['doors', 'encryption', 'web', 'version'] as const) expect(partState(site({ checked }), p).state).toBe('skipped')
    expect(partState(site({ checked, place: 'public' }), 'doors')).toEqual({ state: 'skipped', why: 'security.doorsPublic' })
  })
})
