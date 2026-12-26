import { describe, expect, it } from 'vitest'
import { SERVER_MESSAGES } from './locales/en/server'

const sources = import.meta.glob<string>('../../../../crates/controller/src/**/*.rs', { query: '?raw', import: 'default', eager: true })

/** 값 자리는 이름과 상관없이 {} 로. 붙어 있는 자리는 하나로 봅니다. */
const slots = (s: string) => s.replace(/\{[^{}"\n]*\}/g, '{}').replace(/(?:\{\})+/g, '{}')

/** 러스트에서 조각을 이어 만드는 문구는 고정된 부분만 확인합니다. */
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
