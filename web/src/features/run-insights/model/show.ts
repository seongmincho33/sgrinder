import type { Finding } from '@/entities/test-run'
import { openPage, pointAt, pressTarget, waitForTarget, type PointRequest } from '@/shared/screen'
import { findingText } from './text'

/** 그 테스트 화면을 열고 그래프에서 이상이 난 구간을 짚음 */
export async function showFinding(testId: string, f: Finding): Promise<void> {
  if (location.pathname !== `/tests/${testId}`) await openPage(`/tests/${testId}`)
  // 다른 탭을 보고 있거나 표로 바꿔 놓았으면 그래프가 보이게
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
    // 처음 것으로 스크롤하므로 화면에서 위에 있는 그래프부터. 그래야 둘 다 보임
    if (f.errors) items.reverse()
  } else items.push({ target: f.kind === 'drift' ? 'chart-latency' : 'chart-tps', note: title, ...range })
  await pointAt(items)
}
