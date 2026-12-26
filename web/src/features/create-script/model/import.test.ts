import { describe, expect, it } from 'vitest'
import { harHosts, parseCurl, parseHar, requestName, shellWords, toLuaScript } from './import'

describe('shellWords', () => {
  it('handles quotes, $-strings and line continuations', () => {
    expect(shellWords(`curl 'http://a/b?x=1' \\\n  -H "x-a: \\"q\\"" --data-raw $'{"k":"v\\n"}'`)).toEqual([
      'curl',
      'http://a/b?x=1',
      '-H',
      'x-a: "q"',
      '--data-raw',
      '{"k":"v\n"}',
    ])
  })
})

describe('parseCurl', () => {
  it('reads Chrome "Copy as cURL" output', () => {
    const r = parseCurl(`curl 'https://api.shop.local/orders' \\
  -H 'accept: application/json' \\
  -H 'authorization: Bearer abc' \\
  --data-raw '{"sku":"A-1","qty":2}' \\
  --compressed`)
    expect(r.requests).toHaveLength(1)
    const q = r.requests[0]
    expect(q.method).toBe('POST')
    expect(q.url).toBe('https://api.shop.local/orders')
    expect(q.headers).toContainEqual(['authorization', 'Bearer abc'])
    expect(q.body).toBe('{"sku":"A-1","qty":2}')
  })
  it('takes several commands and -X / -G', () => {
    const r = parseCurl(`curl -X DELETE http://h/x/1\ncurl -G http://h/s -d q=1`)
    expect(r.requests.map((x) => `${x.method} ${x.url}`)).toEqual(['DELETE http://h/x/1', 'GET http://h/s?q=1'])
  })
  it('explains a paste that is not curl', () => {
    expect(() => parseCurl('fetch("http://x")')).toThrow(/curl/)
  })
})

const har = JSON.stringify({
  log: {
    entries: [
      { startedDateTime: '2026-12-18T00:00:00.000Z', time: 100, request: { method: 'GET', url: 'https://shop.local/', headers: [{ name: 'Host', value: 'shop.local' }, { name: 'accept', value: 'text/html' }] }, _resourceType: 'document' },
      { startedDateTime: '2026-12-18T00:00:00.050Z', time: 10, request: { method: 'GET', url: 'https://shop.local/app.js' }, _resourceType: 'script' },
      { startedDateTime: '2026-12-18T00:00:02.100Z', time: 80, request: { method: 'POST', url: 'https://shop.local/api/cart/123', headers: [{ name: ':authority', value: 'x' }], postData: { text: '{"qty":1}' } }, _resourceType: 'fetch' },
      { startedDateTime: '2026-12-18T00:00:02.300Z', time: 20, request: { method: 'GET', url: 'https://cdn.other/x.json' }, _resourceType: 'fetch' },
    ],
  },
})

describe('parseHar', () => {
  it('drops static files and other hosts, keeps think time', () => {
    expect(harHosts(har)[0]).toEqual({ host: 'shop.local', count: 3 })
    const r = parseHar(har, { hosts: ['shop.local'] })
    expect(r.requests.map((x) => x.method + ' ' + x.url)).toEqual(['GET https://shop.local/', 'POST https://shop.local/api/cart/123'])
    expect(r.requests[1].thinkSecs).toBe(2)
    expect(r.requests[0].headers).toEqual([['accept', 'text/html']])
    expect(r.notes.join(' ')).toMatch(/1 static file/)
  })
  it('rejects non-HAR text', () => {
    expect(() => parseHar('hello')).toThrow(/HAR/)
  })
})

describe('toLuaScript', () => {
  it('groups ids in names and uses BASE', () => {
    expect(requestName('POST', 'https://a/api/cart/123?x=1')).toBe('POST /api/cart/{id}')
    const r = parseHar(har, { hosts: ['shop.local'] })
    const s = toLuaScript(r.requests, 'HAR')
    expect(s).toContain('local BASE = env.BASE_URL or "https://shop.local"')
    expect(s).toContain('http.post(BASE .. "/api/cart/123", "{\\"qty\\":1}", { name = "POST /api/cart/{id}" })')
    expect(s).toContain('sleep(2)')
    expect(s).toContain('check(r2.status < 400, "POST /api/cart/{id} ok", r2)')
  })
})
