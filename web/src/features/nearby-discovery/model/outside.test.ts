import { expect, it } from 'vitest'
import { isPublicAddress, ownPublicAddress } from './outside'

it('tells public addresses from those that only work inside', () => {
  for (const ip of ['203.0.113.7', '8.8.8.8', '172.32.0.1', '100.128.0.1', '192.169.0.1']) expect(isPublicAddress(ip), ip).toBe(true)
  for (const ip of ['10.5.101.1', '172.21.0.6', '192.168.0.5', '100.101.2.3', '169.254.1.1', '192.0.2.2', '198.18.0.1', '127.0.0.1', '224.0.0.1', '', 'fe80::1']) expect(isPublicAddress(ip), ip).toBe(false)
})

it('notices a computer that sits on the internet directly', () => {
  const net = (addr: string) => ({ iface: 'eth0', addr, cidr: `${addr}/24`, suggested: `${addr}/24`, private: false, container: false })
  expect(ownPublicAddress([net('10.0.1.7'), net('203.0.113.7')])).toBe('203.0.113.7')
  expect(ownPublicAddress([net('10.0.1.7'), net('100.101.2.3')])).toBe(null)
})
