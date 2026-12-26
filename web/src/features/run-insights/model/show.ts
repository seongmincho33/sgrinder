import type { Finding } from '@/entities/test-run'
import { openPage, pointAt, pressTarget, waitForTarget, type PointRequest } from '@/shared/screen'
import { findingText } from './text'

/** Opens that test's screen and points at the stretch with the anomaly on the chart */
export async function showFinding(testId: string, f: Finding): Promise<void> {
  if (location.pathname !== `/tests/${testId}`) await openPage(`/tests/${testId}`)
  // Make the chart visible if another tab or the table view is open
  for (const id of ['tab-result', 'report-tab-summary', 'charts-as-table']) {
    if (await waitForTarget('chart-tps', 50)) break
    if (await waitForTarget(id, 50)) await pressTarget(id)
  }
  const { title, details } = findingText(f)
  const range = { from_secs: f.from, to_secs: f.to }
  const items: PointRequest[] = []
  if (f.kind === 'incident') {
    const charts = [f.errors && 'chart-errors', f.latency && 'chart-latency', f.tps && 'chart-tps'].filter((x): x is string => !!x)
    charts.slice(0, 2).forEach((target, i) => items.push({ target, note: i ? details[0] : title, ...range }))
    // It scrolls to the first one, so start with the chart that is higher on the screen. Then both are visible
    if (f.errors) items.reverse()
  } else items.push({ target: f.kind === 'drift' ? 'chart-latency' : 'chart-tps', note: title, ...range })
  await pointAt(items)
}
