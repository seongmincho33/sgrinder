import { describe, expect, it } from 'vitest'
import { checkCidr, parsePorts } from './ports'

describe('parsePorts', () => {
  it('splits on commas and spaces and drops duplicates', () => {
    expect(parsePorts('80, 443 8080,80')).toEqual({ ports: [80, 443, 8080], bad: null })
  })
  it('reports the bad part', () => {
    expect(parsePorts('80, http').bad).toBe('http')
    expect(parsePorts('70000').bad).toBe('70000')
  })
})

describe('checkCidr', () => {
  it('accepts small private ranges', () => {
    expect(checkCidr('10.0.1.0/24')).toBeNull()
    expect(checkCidr('172.31.0.0/22')).toBeNull()
    expect(checkCidr('192.168.0.7')).toBeNull()
  })
  it('rejects public, wide or malformed ranges', () => {
    expect(checkCidr('8.8.8.0/24')).toMatch('private')
    expect(checkCidr('10.0.0.0/16')).toMatch('/22')
    expect(checkCidr('10.0.1')).toMatch('IPv4')
  })
})
