import { describe, expect, it } from 'vitest'
import { createMockApi } from '@/shared/api'
import { scriptTemplate } from './template'

describe('scriptTemplate', () => {
  it('builds a valid script with headers, cookies, params and body', async () => {
    const src = scriptTemplate({
      url: 'https://api.example.com/orders',
      method: 'POST',
      headers: [['Content-Type', 'application/json']],
      cookies: [['sid', 'abc']],
      params: [['debug', '1']],
      body: '{"id": 1}',
    })
    expect(src).toContain('local URL = "https://api.example.com/orders?debug=1"')
    expect(src).toContain('["content-type"] = "application/json"')
    expect(src).toContain('["cookie"] = "sid=abc"')
    expect(src).toContain('http.post(URL, BODY')
    expect((await createMockApi({ seed: false }).validateScript(src, [])).ok).toBe(true)
  })
})
