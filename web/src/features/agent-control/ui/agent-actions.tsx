import { Button } from '@/shared/ui'
import { useAgentControl } from '../model/mutations'

/** 승인한 에이전트만 테스트에 쓰입니다. */
export function ApproveToggle({ id, approved, name }: { id: string; approved: boolean; name?: string }) {
  const { approve } = useAgentControl()
  return (
    <button
      type="button"
      role="switch"
      aria-checked={approved}
      aria-label={`${name ?? '에이전트'} 승인`}
      className="switch"
      disabled={approve.isPending}
      onClick={() => approve.mutate({ id, approved: !approved })}
    >
      <span className="switch__track" aria-hidden>
        <span className="switch__thumb" />
      </span>
      {approved ? '승인됨' : '승인 안 됨'}
    </button>
  )
}

/** 선택한 에이전트 중지 / 최신 버전으로 업데이트 */
export function AgentBulkActions({ ids, single }: { ids: string[]; single?: boolean }) {
  const { stop, update } = useAgentControl()
  const n = single ? '' : ids.length ? ` (${ids.length})` : ''
  return (
    <span className="toolbar">
      <Button size="sm" disabled={!ids.length || update.isPending} onClick={() => update.mutate(ids)}>
        {single ? '최신 버전으로 업데이트' : `선택 업데이트${n}`}
      </Button>
      <Button size="sm" disabled={!ids.length || stop.isPending} onClick={() => stop.mutate(ids)}>
        {single ? '에이전트 중지' : `선택 중지${n}`}
      </Button>
    </span>
  )
}
