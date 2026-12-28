import { describe, expect, it } from 'vitest'
import type { DiscoveryAgent, NetInfo } from '@/shared/api'
import { inContainer, lookouts, networkOf, ownRange, wholeNetwork } from './agents'

const net = (addr: string, container = false): NetInfo => {
  const range = `${addr.split('.').slice(0, 3).join('.')}.0/24`
  return { iface: container ? 'docker0' : 'en0', addr, cidr: range, suggested: range, private: true, container }
}
const agent = (id: string, networks: NetInfo[], more: Partial<DiscoveryAgent> = {}): DiscoveryAgent => ({
  id, name: id, host: id, region: 'default', state: 'ready', approved: true, supported: true, allowed: true, computer: ['127.0.0.1'], networks, ...more,
})
const lan = agent('lan', [net('172.17.0.1', true), net('192.168.0.5')])
const box = agent('box', [net('172.18.0.3', true)])

describe('nearby server scan', () => {
  it('offers agents on a real network first and leaves out those that refuse', () => {
    const busy = agent('busy', [net('10.0.1.4')], { state: 'busy' })
    const off = agent('off', [net('10.0.1.5')], { allowed: false })
    expect(lookouts([box, off, busy, lan]).map((a) => a.id)).toEqual(['lan', 'busy', 'box'])
    expect(inContainer(lan)).toBe(false)
    expect(inContainer(box)).toBe(true)
  })
  it('suggests the range of the real network', () => {
    expect(ownRange(lan)).toBe('192.168.0.0/24')
    expect(ownRange(agent('x', []))).toBe('')
  })
  it('knows whether the agent is part of a range', () => {
    expect(networkOf('192.168.0.0/26', lan.networks)?.addr).toBe('192.168.0.5')
    expect(networkOf('10.0.1.0/24', lan.networks)).toBeUndefined()
  })
  it('turns an address into its network', () => {
    expect(wholeNetwork(' 192.168.0.23 ')).toBe('192.168.0.0/24')
    expect(wholeNetwork('192.168.0.0/24')).toBeNull()
  })
})
