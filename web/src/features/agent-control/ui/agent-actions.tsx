import { tx } from '@/shared/i18n'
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
      aria-label={tx('agentControl.approveName', { name: name ?? tx('agentControl.agent') })}
      className="switch"
      disabled={approve.isPending}
      onClick={() => approve.mutate({ id, approved: !approved })}
    >
      <span className="switch__track" aria-hidden>
        <span className="switch__thumb" />
      </span>
      {approved ? tx('agentControl.approved') : tx('agentControl.notApproved')}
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
        {single ? tx('agentControl.updateToTheLatestVersion') : tx('agentControl.updateSelected', { n })}
      </Button>
      <Button size="sm" disabled={!ids.length || stop.isPending} onClick={() => stop.mutate(ids)}>
        {single ? tx('agentControl.stopAgent') : tx('agentControl.stopSelected', { n })}
      </Button>
    </span>
  )
}
