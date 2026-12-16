import type { TestRun } from '@/shared/api'

const csvCell = (v: string | number) => (typeof v === 'string' && /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : String(v))

/** nGrinder 의 CSV 다운로드처럼 구간마다 전체와 요청별 값을 한 줄에. */
export function timelineCsv(t: TestRun): string {
  const r = t.report!
  const names = [...new Set(r.timeline.flatMap((x) => Object.keys(x.per_request ?? {})))]
  const head = [
    'elapsed_secs', 'vusers', 'tps', 'requests', 'errors', 'mean_ms', 'mttfb_ms', 'p50_ms', 'p95_ms', 'p99_ms', 'bytes', 'failed_checks',
    ...names.flatMap((n) => [`${n} tps`, `${n} errors`, `${n} mean_ms`, `${n} mttfb_ms`]),
  ]
  const rows = r.timeline.map((x) =>
    [
      x.elapsed_secs, x.active_vusers, x.rps, x.requests, x.errors, x.mean_ms, x.mttfb_ms, x.p50_ms, x.p95_ms, x.p99_ms, x.bytes, x.failed_checks,
      ...names.flatMap((n): (string | number)[] => {
        const q = x.per_request?.[n]
        return q ? [q.requests, q.errors, q.mean_ms, q.mttfb_ms] : ['', '', '', '']
      }),
    ]
      .map((v) => csvCell(v))
      .join(','),
  )
  return [head.map(csvCell).join(','), ...rows].join('\n')
}

