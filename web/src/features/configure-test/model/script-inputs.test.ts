import { describe, expect, it } from 'vitest'
import { dataFileRefs, envRefs } from './script-inputs'

describe('script inputs', () => {
  const src = `-- env.IGNORED in a comment
local users = data.csv("resources/users.csv")
local BASE = env.BASE_URL or "x"
http.get(BASE, { headers = { a = env.API_TOKEN } })`
  it('finds env names outside comments', () => {
    expect(envRefs(src)).toEqual(['BASE_URL', 'API_TOKEN'])
  })
  it('resolves data files next to the script', () => {
    const r = dataFileRefs('shop/login.lua', src, [
      { path: 'shop/resources/users.csv', kind: 'file', size: 30, revision: 1, modified_at_unix_ms: 0, message: '' },
    ])
    expect(r).toEqual([{ name: 'resources/users.csv', path: 'shop/resources/users.csv', found: true, size: 30 }])
    expect(dataFileRefs('a.lua', src, [])[0].found).toBe(false)
  })
})
