import { describe, expect, it } from 'vitest'
import type { ErrorSample } from '@/shared/api'
import { groupSamples, prettyBody, toCurl } from './error-samples'

const s = (p: Partial<ErrorSample>): ErrorSample => ({
  at_unix_ms: 0, vu: 1, name: 'login', method: 'POST', url: 'https://x/api', status: 500, error: 'HTTP 500', detail: '',
  duration_ms: 10, request_headers: [], request_body: '', request_bytes: 0, response_headers: [], response_body: '', response_bytes: 0, ...p,
})

describe('error samples', () => {
  it('groups by name and error, newest group first', () => {
    const g = groupSamples([s({ at_unix_ms: 1 }), s({ at_unix_ms: 5, error: 'timeout' }), s({ at_unix_ms: 2 })])
    expect(g.map((x) => [x.error, x.samples.length])).toEqual([['timeout', 1], ['HTTP 500', 2]])
  })
  it('builds a curl command with quoting', () => {
    expect(toCurl(s({ request_headers: [['content-type', 'application/json']], request_body: `{"a":"it's"}` }))).toBe(
      `curl -i -X POST 'https://x/api' -H 'content-type: application/json' --data-raw '{"a":"it'\\''s"}'`,
    )
  })
  it('pretty prints json only', () => {
    expect(prettyBody('{"a":1}')).toBe('{\n  "a": 1\n}')
    expect(prettyBody('<html>')).toBe('<html>')
  })
})
