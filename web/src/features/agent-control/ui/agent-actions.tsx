import { Button, Checkbox } from '@/shared/ui'
import { useAgentControl } from '../model/mutations'

/** 승인한 에이전트만 테스트에 쓰입니다. */
export function ApproveToggle({ id, approved }: { id: string; approved: boolean }) {
  const { approve } = useAgentControl()
  return <Checkbox label={approved ? '승인됨' : '미승인'} checked={approved} disabled={approve.isPending} onChange={(v) => approve.mutate({ id, approved: v })} />
}

/** 선택한 에이전트 중지 / 최신 버전으로 업데이트 */
export function AgentBulkActions({ ids }: { ids: string[] }) {
  const { stop, update } = useAgentControl()
  return (
    <span className="toolbar">
      <Button size="sm" disabled={!ids.length || update.isPending} onClick={() => update.mutate(ids)}>
        업데이트{ids.length ? ` (${ids.length})` : ''}
      </Button>
      <Button size="sm" disabled={!ids.length || stop.isPending} onClick={() => stop.mutate(ids)}>
        중지{ids.length ? ` (${ids.length})` : ''}
      </Button>
    </span>
  )
}
