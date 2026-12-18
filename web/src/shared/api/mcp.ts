import type { ConfirmItem } from './assistant'
import { requestJson } from './request'

/** 외부 AI(Claude Code 등)가 붙는 MCP 연결 설정. 토큰 자체는 발급할 때 한 번만 내려옵니다. */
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

/** MCP 로 들어와 사람의 승인을 기다리는 작업 */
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
