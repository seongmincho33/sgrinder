import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ConfirmCard } from '@/features/assistant-chat'
import { mcpApi, type McpApproval } from '@/shared/api'
import { languageCode, serverText, tr, tx } from '@/shared/i18n'
import { API_MODE } from '@/shared/config'
import { Alert } from '@/shared/ui'

const KEY = ['mcp', 'approvals'] as const

/**
 * Approval cards for actions requested by outside AI tools (MCP). They stack up at the top right of every screen.
 * When MCP is off the list is empty and nothing is drawn.
 */
export function McpApprovals() {
  const qc = useQueryClient()
  const [result, setResult] = useState<{ tone: 'good' | 'critical'; text: string } | null>(null)
  const list = useQuery({
    queryKey: KEY,
    queryFn: mcpApi.listApprovals,
    enabled: API_MODE === 'http',
    refetchInterval: 2000,
    retry: false,
  })
  const decide = useMutation({
    mutationFn: ({ a, approved }: { a: McpApproval; approved: boolean }) => mcpApi.decide(a.id, approved),
    onSuccess: (r, { a, approved }) => {
      if (!approved) setResult({ tone: 'good', text: tx('mcpApprovals.declinedTitle', { title: serverText(a.item.title) }) })
      else if (r.ok) setResult({ tone: 'good', text: tx('mcpApprovals.approvedAndRan', { title: serverText(a.item.title) }) })
      else setResult({ tone: 'critical', text: tx('mcpApprovals.couldntRun', { error: serverText(r.error ?? '') }) })
      void qc.invalidateQueries({ queryKey: KEY })
      setTimeout(() => setResult(null), 6000)
    },
    onError: (e) => setResult({ tone: 'critical', text: e.message }),
  })
  const items = list.data ?? []
  if (!items.length && !result) return null
  return (
    <aside className="mcp-approvals" aria-label={tx('mcpApprovals.externalAiApprovalRequests')} aria-live="polite">
      {items.map((a) => (
        <div key={a.id} className="mcp-approvals__item">
          <div className="mcp-approvals__from">{tr('mcpApprovals.requestedByExternalAi', { client: <strong>{a.client}</strong>, time: new Date(a.created_at_unix_ms).toLocaleTimeString(languageCode()) })}</div>
          <ConfirmCard
            item={a.item}
            disabled={decide.isPending}
            onDecide={(approved) => decide.mutate({ a, approved })}
          />
        </div>
      ))}
      {result && <Alert tone={result.tone}>{result.text}</Alert>}
    </aside>
  )
}
