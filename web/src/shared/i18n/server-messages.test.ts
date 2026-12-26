import { describe, expect, it } from 'vitest'
import { SERVER_MESSAGES } from './locales/en/server'

const sources = import.meta.glob<string>('../../../../crates/controller/src/**/*.rs', { query: '?raw', import: 'default', eager: true })

/** Turns value slots into {} whatever their name. Adjacent slots count as one. */
const slots = (s: string) => s.replace(/\{[^{}"\n]*\}/g, '{}').replace(/(?:\{\})+/g, '{}')

/** For messages that Rust builds from pieces, only the fixed parts are checked. */
const COMPOSED: Record<string, string> = {
  'Agent not found': '{} not found',
  'Failed request: {request} -> {response}': 'Failed request: {} {} -> {}',
}
const needle = (m: string) => COMPOSED[m] ?? slots(m).replace(/^\{\}(?= \()/, '')

describe('controller messages', () => {
  const rust = slots(
    Object.values(sources)
      .join('\n')
      .replace(/\\\n\s*/g, '')
      .replace(/\\"/g, '"'),
  )
  it('finds the controller sources', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(5)
  })
  it('every translated template still exists in the Rust code', () => {
    expect(SERVER_MESSAGES.filter((m) => !rust.includes(needle(m)))).toEqual([])
  })
})
