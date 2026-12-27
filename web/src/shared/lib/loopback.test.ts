import { describe, expect, it } from 'vitest'
import { hostOf, isLoopback } from './loopback'

describe('loopback', () => {
  it('takes the host out of an address as typed', () => {
    expect(hostOf(' https://Shop.test:8443/a?b=1 ')).toBe('shop.test')
    expect(hostOf('[::1]:3000/x')).toBe('[::1]')
  })
  it('knows the names of this computer', () => {
    for (const a of ['localhost', 'http://localhost:8080/x', '127.0.0.1:3000', 'app.localhost', '[::1]:80']) expect(isLoopback(a)).toBe(true)
    for (const a of ['', '192.168.0.7', 'localhost.example.com', '127.0.0.1.example.com']) expect(isLoopback(a)).toBe(false)
  })
  it('lets the IP decide', () => {
    expect(isLoopback('localhost', '192.168.0.7')).toBe(false)
    expect(isLoopback('shop.test', '127.0.0.1')).toBe(true)
  })
})
