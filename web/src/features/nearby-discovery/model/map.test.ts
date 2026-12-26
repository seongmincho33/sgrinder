import { describe, expect, it } from 'vitest'
import type { DiscoveredService, NearbyDevice, NetworkPresence } from '@/shared/api'
import { doorAnswers, doorKind, isContainerRange, looksIsolated, networkOf, verdict, wholeNetwork, zones } from './map'

const svc = (host: string, port: number, more: Partial<DiscoveredService> = {}) =>
  ({ host, port, base_url: `http://${host}:${port}`, reach: 'network', this_computer: false, recommendation: { kind: 'Web server' }, ...more }) as DiscoveredService

describe('zones', () => {
  it('puts both addresses of this computer into one place', () => {
    const z = zones({
      presence: null,
      this_computer: true,
      services: [
        svc('127.0.0.1', 5432, { this_computer: true, reach: 'local_only' }),
        svc('192.168.0.1', 80),
        svc('192.168.0.5', 3000, { this_computer: true }),
        svc('192.168.0.9', 80),
        svc('192.168.0.9', 8080),
      ],
    })
    expect(z.self).toMatchObject({ ip: '192.168.0.5', role: 'this' })
    expect(z.self!.doors.map((d) => d.port)).toEqual([5432, 3000])
    expect(z.network.map((h) => [h.ip, h.role, h.doors.length])).toEqual([['192.168.0.1', 'router', 1], ['192.168.0.9', 'other', 2]])
  })
  it('keeps containers apart, and shows this computer even with nothing open', () => {
    const z = zones({ presence: null, this_computer: true, services: [svc('172.18.0.2', 8080, { reach: 'docker' })] })
    expect(z.self!.doors).toEqual([])
    expect(z.docker.map((h) => h.role)).toEqual(['container'])
    expect(zones({ presence: null, this_computer: false, services: [] }).self).toBeNull()
  })
})

const device = (host: string, more: Partial<NearbyDevice> = {}): NearbyDevice => ({ host, evidence: 'refused', reach: 'network', closed: [], rejected: [], silent: [], ...more })
const presence = (devices: NearbyDevice[], more: Partial<NetworkPresence> = {}): NetworkPresence => ({ devices, unknown: 200, unreachable: 0, on_link: true, unreliable: false, ...more })

describe('devices without a server', () => {
  const ports = [80, 443, 3306]
  it('shows them in the right zone, in address order, once', () => {
    const z = zones({
      this_computer: true,
      services: [svc('192.168.0.20', 80)],
      presence: presence([
        device('192.168.0.1', { closed: ports }),
        device('192.168.0.9', { closed: ports }),
        device('192.168.0.20', { evidence: 'open', closed: [443], silent: [3306] }),
        device('192.168.0.30', { evidence: 'open' }),
        device('172.18.0.1', { reach: 'docker' }),
      ]),
    })
    expect(z.network.map((h) => [h.ip, h.role])).toEqual([['192.168.0.1', 'router'], ['192.168.0.9', 'quiet'], ['192.168.0.20', 'other'], ['192.168.0.30', 'other']])
    expect(z.docker.map((h) => h.role)).toEqual(['gateway'])
    expect(doorAnswers(z.network[2], ports).map((a) => a.state)).toEqual(['open', 'closed', 'silent'])
    expect(doorAnswers(z.self!, ports)).toEqual([])
  })
  it('says how a device looks', () => {
    const look = (...s: ('open' | 'closed' | 'rejected' | 'silent')[]) => verdict(s.map((state) => ({ state })))
    expect(look()).toBeNull()
    expect(look('open', 'closed')).toBeNull()
    expect(look('closed', 'closed')).toBe('closed')
    expect(look('open', 'silent')).toBe('partly')
    expect(look('silent', 'silent')).toBe('silent')
    expect(look('silent', 'rejected')).toBe('rejected')
  })
  it('suspects a wall between devices only where they could be seen', () => {
    const p = presence([device('192.168.0.1')])
    expect(looksIsolated({ hosts: 254, presence: p })).toBe(true)
    expect(looksIsolated({ hosts: 254, presence: { ...p, on_link: false } })).toBe(false)
    expect(looksIsolated({ hosts: 254, presence: presence([device('192.168.0.9')]) })).toBe(false)
    expect(looksIsolated({ hosts: 254, presence: null })).toBe(false)
  })
})

describe('helpers', () => {
  it('tells doors apart', () => {
    expect(doorKind(svc('a', 80))).toBe('web')
    expect(doorKind(svc('a', 3306, { base_url: '', recommendation: { kind: 'Database' } as never }))).toBe('database')
    expect(doorKind(svc('a', 22, { base_url: '' }))).toBe('other')
  })
  it('turns an address into its network', () => {
    expect(wholeNetwork(' 192.168.0.23 ')).toBe('192.168.0.0/24')
    expect(wholeNetwork('192.168.0.0/24')).toBeNull()
  })
  it('recognizes a container range', () => {
    const n = { iface: 'eth0', addr: '172.18.0.3', cidr: '172.18.0.0/16', suggested: '172.18.0.0/24', private: true, container: true }
    expect(isContainerRange('172.18.0.0/24', [n])).toBe(true)
    expect(isContainerRange('172.18.3.0/28', [n])).toBe(true)
    expect(isContainerRange('172.19.0.0/24', [n])).toBe(false)
    expect(isContainerRange('10.0.1.0/24', [n])).toBe(false)
    expect(isContainerRange('', [n])).toBe(false)
    expect(networkOf('172.18.0.0/24', [n])).toBe(n)
  })
})
