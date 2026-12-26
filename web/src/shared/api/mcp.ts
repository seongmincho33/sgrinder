import type { ConfirmItem } from './assistant'
import { requestJson } from './request'

/** MCP connection settings for outside AI tools (Claude Code and so on). The token itself is sent only once, when it is issued. */
export interface McpSettings {
  enabled: boolean
  token_hint: string | null
  created_at_unix_ms: number | null
  last_used_at_unix_ms: number | null
  last_client: string | null
  persisted: boolean
  path: string
  protocol_versions: string[]
}

/** An action that came in through MCP and waits for a person's approval */
export interface McpApproval {
  id: string
  client: string
  created_at_unix_ms: number
  item: ConfirmItem
}

export const mcpApi = {
  getSettings: () => requestJson<McpSettings>('GET', '/api/mcp'),
  issueToken: () => requestJson<{ token: string; settings: McpSettings }>('POST', '/api/mcp/token'),
  revokeToken: () => requestJson<McpSettings>('DELETE', '/api/mcp/token'),
  listApprovals: () => requestJson<McpApproval[]>('GET', '/api/mcp/approvals'),
  decide: (id: string, approved: boolean) =>
    requestJson<{ ok: boolean; error?: string }>('POST', `/api/mcp/approvals/${encodeURIComponent(id)}`, { approved }),
}
