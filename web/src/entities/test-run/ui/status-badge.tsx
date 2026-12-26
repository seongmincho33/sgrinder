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

/** Every state has its own icon shape, text and color, so it can be read without telling colors apart. */
export function StatusBadge({ status }: { status: TestStatus }) {
  const [icon, tone] = LOOK[status]
  return (
    <StateBadge icon={icon} tone={tone}>
      {STATUS_LABEL[status]}
    </StateBadge>
  )
}
