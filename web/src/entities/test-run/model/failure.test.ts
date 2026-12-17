import { describe, expect, it } from 'vitest'
import { explainFailure } from './failure'

describe('explainFailure', () => {
  it('finds the script line and explains a typo', () => {
    const f = explainFailure("shop/login.lua:12: attempt to call a nil value (global 'htpp')")
    expect(f).toMatchObject({ path: 'shop/login.lua', line: 12, message: "attempt to call a nil value (global 'htpp')" })
    expect(f?.hint).toContain("'htpp'")
  })
  it('keeps messages without a location', () => {
    expect(explainFailure('사용 가능한 에이전트가 1대뿐입니다')).toMatchObject({ path: null, line: null })
    expect(explainFailure(null)).toBeNull()
  })
})
