import { tx } from '@/shared/i18n'
import { Button } from '@/shared/ui'
import { useAgentControl } from '../model/mutations'

/** Only approved agents are used for tests. */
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

/** Stop the selected agents */
export function AgentBulkActions({ ids, single }: { ids: string[]; single?: boolean }) {
  const { stop } = useAgentControl()
  const n = single ? '' : ids.length ? ` (${ids.length})` : ''
  return (
    <span className="toolbar">
      <Button size="sm" disabled={!ids.length || stop.isPending} onClick={() => stop.mutate(ids)}>
        {single ? tx('agentControl.stopAgent') : tx('agentControl.stopSelected', { n })}
      </Button>
    </span>
  )
}
