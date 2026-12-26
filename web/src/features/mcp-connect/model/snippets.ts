import { tx } from '@/shared/i18n'

export interface McpSnippet {
  id: string
  label: string
  where: string
  code: string
}

/** Connection settings for each client. Uses a placeholder without a token. */
export function mcpSnippets(url: string, token: string | null): McpSnippet[] {
  const t = token ?? tx('mcpConnect.apiToken')
  return [
    {
      id: 'claude-code',
      label: 'Claude Code',
      where: tx('mcpConnect.runOnceInATerminal'),
      code: `claude mcp add --transport http sgrinder ${url} \\\n  --header "Authorization: Bearer ${t}"`,
    },
    {
      id: 'claude-desktop',
      label: tx('mcpConnect.claudeDesktop'),
      where: tx('mcpConnect.settingsDeveloperEditConfigClaude'),
      code: JSON.stringify(
        {
          mcpServers: {
            sgrinder: {
              command: 'npx',
              args: ['-y', 'mcp-remote', url, '--allow-http', '--header', 'Authorization:${SGRINDER_AUTH}'],
              env: { SGRINDER_AUTH: `Bearer ${t}` },
            },
          },
        },
        null,
        2,
      ),
    },
    {
      id: 'cursor',
      label: 'Cursor',
      where: tx('mcpConnect.cursorMcpJsonOrCursor'),
      code: JSON.stringify({ mcpServers: { sgrinder: { url, headers: { Authorization: `Bearer ${t}` } } } }, null, 2),
    },
  ]
}
