import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ConfirmCard } from '@/features/assistant-chat'
import { mcpApi, type McpApproval } from '@/shared/api'
import { API_MODE } from '@/shared/config'
import { Alert } from '@/shared/ui'

const KEY = ['mcp', 'approvals'] as const

/**
 * 외부 AI(MCP)가 요청한 작업의 승인 카드. 어느 화면에서나 오른쪽 위에 쌓입니다.
 * MCP 가 꺼져 있으면 목록이 비어 있어 아무것도 그리지 않습니다.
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
      if (!approved) setResult({ tone: 'good', text: `거부했습니다: ${a.item.title}` })
      else if (r.ok) setResult({ tone: 'good', text: `승인해서 실행했습니다: ${a.item.title}` })
      else setResult({ tone: 'critical', text: `실행하지 못했습니다: ${r.error ?? ''}` })
      void qc.invalidateQueries({ queryKey: KEY })
      setTimeout(() => setResult(null), 6000)
    },
    onError: (e) => setResult({ tone: 'critical', text: e.message }),
  })
  const items = list.data ?? []
  if (!items.length && !result) return null
  return (
    <aside className="mcp-approvals" aria-label="외부 AI 승인 요청" aria-live="polite">
      {items.map((a) => (
        <div key={a.id} className="mcp-approvals__item">
          <div className="mcp-approvals__from">
            외부 AI <strong>{a.client}</strong> 의 요청 · {new Date(a.created_at_unix_ms).toLocaleTimeString()}
          </div>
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
