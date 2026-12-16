import type { TestRun } from '@/shared/api'
import { Button } from '@/shared/ui'

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const safe = (s: string) => s.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60)

/** CLI 의 --out 과 같은 형식의 JSON, 그리고 1초 타임라인 CSV. */
export function ExportButtons({ test }: { test: TestRun }) {
  const r = test.report
  if (!r) return null
  const base = `sgrinder_${safe(test.name)}_${test.id}`
  const csv = () => {
    const head = 'elapsed_secs,active_vusers,requests,errors,rps,p50_ms,p95_ms,p99_ms,failed_checks'
    const rows = r.timeline.map((t) =>
      [t.elapsed_secs, t.active_vusers, t.requests, t.errors, t.rps, t.p50_ms, t.p95_ms, t.p99_ms, t.failed_checks].join(','),
    )
    download(`${base}_timeline.csv`, [head, ...rows].join('\n'), 'text/csv')
  }
  return (
    <span style={{ display: 'inline-flex', gap: 8 }}>
      <Button size="sm" onClick={() => download(`${base}.json`, JSON.stringify(r, null, 2), 'application/json')}>
        JSON
      </Button>
      <Button size="sm" onClick={csv}>
        CSV
      </Button>
      <Button size="sm" onClick={() => window.print()}>
        인쇄 / PDF
      </Button>
    </span>
  )
}
