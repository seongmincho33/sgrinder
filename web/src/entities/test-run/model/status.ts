import type { TestStatus } from '@/shared/api'
import { tx } from '@/shared/i18n'

export const STATUS_LABEL: Record<TestStatus, string> = {
  ready: tx('common.ready'),
  scheduled: tx('testRun.scheduled'),
  queued: tx('testRun.preparing'),
  running: tx('common.running'),
  stopping: tx('testRun.stopping'),
  finished: tx('testRun.finished'),
  stopped: tx('testRun.stopped'),
  failed: tx('common.failed'),
  canceled: tx('testRun.scheduleCanceled'),
}
