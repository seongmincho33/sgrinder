import { afterEach, describe, expect, it } from 'vitest'
import { switchLocale } from './locale'
import { serverText, tx } from './translate'

afterEach(() => switchLocale('en'))

describe('serverText', () => {
  it('keeps the original in English', () => {
    expect(serverText('Test not found')).toBe('Test not found')
  })
  it('translates messages with values, including nested ones', async () => {
    await switchLocale('ko')
    expect(serverText('Test not found')).not.toMatch(/[a-z]{4}/)
    const nested = serverText('Failed: Script shop/a.lua not found')
    expect(nested).toContain('shop/a.lua')
    expect(nested).not.toContain('not found')
  })
  it('leaves unknown messages alone', async () => {
    await switchLocale('de')
    expect(serverText('os error 98: address in use')).toBe('os error 98: address in use')
    expect(serverText('')).toBe('')
  })
})

describe('tx', () => {
  it('picks singular and plural', () => {
    expect(tx('common.nIterations', { n: 1 })).toMatch(/iteration$/)
    expect(tx('common.nIterations', { n: 2 })).toMatch(/iterations$/)
  })
})
