import type { TestStatus } from '@/shared/api'
import { STATUS_LABEL } from '../model/status'
import './test-run.css'

/** 상태는 색만으로 구분하지 않도록 항상 글자와 함께 보여줍니다. */
export function StatusBadge({ status }: { status: TestStatus }) {
  return (
    <span className={`status-badge status-badge--${status}`}>
      <span className="status-badge__dot" aria-hidden />
      {STATUS_LABEL[status]}
    </span>
  )
}
