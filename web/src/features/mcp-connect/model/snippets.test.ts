import { describe, expect, it } from 'vitest'
import { mcpSnippets } from './snippets'

describe('mcpSnippets', () => {
  it('puts the url and token into every client config', () => {
    const s = mcpSnippets('http://localhost:7777/mcp', 'sgr_abc')
    expect(s.map((x) => x.id)).toEqual(['claude-code', 'claude-desktop', 'cursor'])
    for (const x of s) {
      expect(x.code).toContain('http://localhost:7777/mcp')
      expect(x.code).toContain('sgr_abc')
    }
    expect(JSON.parse(s[2].code).mcpServers.sgrinder.headers.Authorization).toBe('Bearer sgr_abc')
  })
  it('uses a placeholder without a token', () => {
    expect(mcpSnippets('u', null)[0].code).toContain('<API token>')
  })
})
