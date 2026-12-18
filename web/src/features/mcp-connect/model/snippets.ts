export interface McpSnippet {
  id: string
  label: string
  where: string
  code: string
}

/** 클라이언트별 연결 설정. token 이 없으면 자리 표시자를 넣습니다. */
export function mcpSnippets(url: string, token: string | null): McpSnippet[] {
  const t = token ?? '<API 토큰>'
  return [
    {
      id: 'claude-code',
      label: 'Claude Code',
      where: '터미널에서 한 번 실행',
      code: `claude mcp add --transport http sgrinder ${url} \\\n  --header "Authorization: Bearer ${t}"`,
    },
    {
      id: 'claude-desktop',
      label: 'Claude 데스크톱',
      where: '설정 → 개발자 → 구성 편집 (claude_desktop_config.json). Node.js 가 필요합니다',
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
      where: '~/.cursor/mcp.json (또는 프로젝트의 .cursor/mcp.json)',
      code: JSON.stringify({ mcpServers: { sgrinder: { url, headers: { Authorization: `Bearer ${t}` } } } }, null, 2),
    },
  ]
}
