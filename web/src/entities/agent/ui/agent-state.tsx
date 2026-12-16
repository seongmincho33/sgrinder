import type { AgentState } from '@/shared/api'

const LABEL: Record<AgentState, string> = { ready: '대기', busy: '테스트 중', offline: '연결 끊김', updating: '업데이트 중' }
const COLOR: Record<AgentState, string> = {
  ready: 'var(--good)',
  busy: 'var(--accent)',
  offline: 'var(--text-3)',
  updating: 'var(--warning)',
}

export function AgentStateBadge({ state }: { state: AgentState }) {
  return (
    <span className="chip">
      <span style={{ width: 8, height: 8, borderRadius: '50%', background: COLOR[state] }} aria-hidden />
      {LABEL[state]}
    </span>
  )
}
