import { expect, it } from 'vitest'
import { isLoopback } from './loopback'

it('knows addresses that mean the computer itself', () => {
  for (const a of ['localhost', ' localhost:3000/a ', 'https://LOCALHOST', 'app.localhost:80', '127.0.0.1:8080', '127.1', 'http://[::1]:5000'])
    expect(isLoopback(a), a).toBe(true)
  for (const a of ['', 'http://', 'localhost.example.com', '192.168.0.1', '127.0.0.1.example.com', 'host.docker.internal'])
    expect(isLoopback(a), a).toBe(false)
})
