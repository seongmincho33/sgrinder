import type { TestRun } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { Button } from '@/shared/ui'
import { timelineCsv } from '../model/csv'

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const safe = (s: string) => s.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60)
/** Report as JSON (same format as --out on the command line), CSV by interval, log, and print. */
export function ExportButtons({ test }: { test: TestRun }) {
  const r = test.report
  if (!r) return null
  const base = `sgrinder_${safe(test.name)}_${test.id}`
  const logs = () =>
    download(
      `${base}_logs.txt`,
      test.logs.map((l) => `${new Date(l.at_unix_ms).toISOString()} ${l.level.toUpperCase()} [${l.source}] ${l.message}`).join('\n'),
      'text/plain',
    )
  return (
    <span className="toolbar">
      <Button size="sm" onClick={() => download(`${base}.json`, JSON.stringify(r, null, 2), 'application/json')}>
        JSON
      </Button>
      <Button size="sm" onClick={() => download(`${base}.csv`, timelineCsv(test), 'text/csv')}>
        CSV
      </Button>
      <Button size="sm" onClick={logs}>{tx('exportReport.log')}</Button>
      <Button size="sm" onClick={() => window.print()}>{tx('exportReport.printPdf')}</Button>
    </span>
  )
}
