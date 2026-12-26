import { describe, expect, it } from 'vitest'
import { LANGUAGES, loadLocale } from './locale'
import { en } from './locales/en/messages'
import { SERVER_MESSAGES } from './locales/en/server'
import { TERM_TEXTS } from './locales/en/terms'

/** Only the names in {name} and {n|one|other}. Their order and number may differ between languages. */
const names = (s: string) => [...new Set([...s.matchAll(/\{(\w+)(?:\|[^{}]*)?\}/g)].map((m) => m[1]))].sort()
const links = (s: string) => [...new Set([...s.matchAll(/\[\[([a-z0-9-]+)/g)].map((m) => m[1]))].sort()

describe.each(LANGUAGES.filter((l) => l.code !== 'en').map((l) => l.code))('locale %s', (code) => {
  it('has every message with the same values as English', async () => {
    const { messages } = await loadLocale(code)
    expect(Object.keys(messages).sort()).toEqual(Object.keys(en).sort())
    for (const [key, text] of Object.entries(en)) {
      const t = messages[key as keyof typeof en]
      if (text.trim()) expect(t.trim(), key).not.toBe('')
      expect(names(t), key).toEqual(names(text))
    }
  })
  it('has every controller message with the same values as English', async () => {
    const { server } = await loadLocale(code)
    for (const text of SERVER_MESSAGES) expect(names(server![text] ?? ''), text).toEqual(names(text))
  })
  it('has every glossary term linking to the same terms as English', async () => {
    const { terms } = await loadLocale(code)
    for (const [id, t] of Object.entries(TERM_TEXTS)) {
      const own = terms[id as keyof typeof TERM_TEXTS]
      expect(own.title && own.summary, id).toBeTruthy()
      expect(links(own.body), id).toEqual(links(t.body))
    }
  })
})
