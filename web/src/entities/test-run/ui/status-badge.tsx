import type { TestStatus } from '@/shared/api'
import { StateBadge, type StateIconKind, type StateTone } from '@/shared/ui'
import { STATUS_LABEL } from '../model/status'
import './test-run.css'

const LOOK: Record<TestStatus, [StateIconKind, StateTone]> = {
  ready: ['hollow', 'neutral'],
  scheduled: ['clock', 'neutral'],
  queued: ['pulse', 'active'],
  running: ['pulse', 'active'],
  stopping: ['pause', 'warning'],
  finished: ['check', 'good'],
  stopped: ['stop', 'warning'],
  failed: ['x', 'critical'],
  canceled: ['slash', 'neutral'],
}

/** 상태마다 아이콘 모양·글자·색이 모두 달라서, 색을 구분하기 어려워도 읽힙니다. */
export function StatusBadge({ status }: { status: TestStatus }) {
  const [icon, tone] = LOOK[status]
  return (
    <StateBadge icon={icon} tone={tone}>
      {STATUS_LABEL[status]}
    </StateBadge>
  )
}
