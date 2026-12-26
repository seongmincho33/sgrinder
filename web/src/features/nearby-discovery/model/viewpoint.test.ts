import { describe, expect, it } from 'vitest'
import type { DiscoveryAgent, NetInfo } from '@/shared/api'
import { lookouts, ownRange, tasksOf, viewpointOf } from './viewpoint'

const net = (addr: string, container: boolean): NetInfo => ({ iface: 'eth0', addr, cidr: `${addr}/24`, suggested: addr.replace(/\d+$/, '0/24'), private: true, container })
const agent = (id: string, networks: NetInfo[], more: Partial<DiscoveryAgent> = {}): DiscoveryAgent => ({ id, name: id, host: '', region: '', state: 'ready', approved: true, supported: true, allowed: true, computer: [], networks, ...more })

const docker = agent('docker', [net('172.21.0.6', true)])
const mac = agent('mac', [net('172.17.0.1', true), net('192.168.0.23', false)])

describe('where to look from', () => {
  it('prefers an agent on a real network to one inside Docker, even a busy one', () => {
    expect(lookouts([docker, { ...mac, state: 'busy' }]).map((a) => a.id)).toEqual(['mac', 'docker'])
    expect(lookouts([docker, mac, { ...mac, id: 'no', allowed: false }, { ...mac, id: 'old', supported: false }]).map((a) => a.id)).toEqual(['mac', 'docker'])
  })
  it('tells a computer that also runs Docker from a container', () => {
    expect([viewpointOf(mac), viewpointOf(docker), viewpointOf(agent('cloud', []))]).toEqual(['network', 'docker', 'network'])
    expect([ownRange(mac), ownRange(docker), ownRange(agent('cloud', []))]).toEqual(['192.168.0.0/24', '172.21.0.0/24', ''])
  })
  it('offers counting only where it works', () => {
    expect(tasksOf(mac)).toContain('count')
    expect(tasksOf(docker)).not.toContain('count')
  })
})
