import { describe, expect, it } from 'vitest'
import { TERMS, isTermId, parseBody } from './terms'

describe('glossary', () => {
  it('every [[link]] and see-also points at an existing term', () => {
    for (const [id, t] of Object.entries(TERMS)) {
      for (const m of t.body.matchAll(/\[\[([a-z0-9-]+)/g)) expect(isTermId(m[1]), `${id} -> ${m[1]}`).toBe(true)
      for (const s of ('see' in t ? t.see : []) ?? []) expect(isTermId(s), `${id} see ${s}`).toBe(true)
    }
  })
  it('parses links with and without labels', () => {
    expect(parseBody('a [[tps]] b [[vuser|사용자]]')).toEqual([
      { text: 'a ' },
      { term: 'tps', label: TERMS.tps.title },
      { text: ' b ' },
      { term: 'vuser', label: '사용자' },
    ])
  })
})
