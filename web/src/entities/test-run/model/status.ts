import type { TestStatus } from '@/shared/api'

export const STATUS_LABEL: Record<TestStatus, string> = {
  queued: '대기 중',
  running: '실행 중',
  stopping: '중지하는 중',
  finished: '완료',
  stopped: '중지됨',
  failed: '실패',
}
