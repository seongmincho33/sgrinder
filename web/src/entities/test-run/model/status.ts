import type { TestStatus } from '@/shared/api'

export const STATUS_LABEL: Record<TestStatus, string> = {
  ready: '준비됨',
  scheduled: '예약됨',
  queued: '준비 중',
  running: '실행 중',
  stopping: '중지하는 중',
  finished: '완료',
  stopped: '중지됨',
  failed: '실패',
  canceled: '예약 취소',
}
