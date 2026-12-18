import { useMemo } from 'react'
import { TimeSeriesChart, type ChartSeries } from '@/shared/ui'
import { fmtCompact, fmtMs } from '@/shared/lib'
import type { RunKpis } from '../model/compare'

const P95: ChartSeries[] = [
  { label: 'p95', color: '--series-1' },
  { label: '기준 p95', color: '--text-3', dash: [4, 4] },
]
const TPS: ChartSeries[] = [
  { label: '평균 TPS', color: '--series-2' },
  { label: '기준 TPS', color: '--text-3', dash: [4, 4] },
]

const md = new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

/**
 * 같은 스크립트로 돌린 실행들의 p95·TPS 추이 (오래된 것 → 최근). 점선은 기준 실행 값.
 * x 축은 실행 순서이고 눈금에는 날짜를 씁니다.
 */
export function TrendCharts({ runs, syncKey }: { runs: RunKpis[]; syncKey?: string }) {
  const ordered = useMemo(() => [...runs].sort((a, b) => a.at - b.at), [runs])
  const base = ordered.find((r) => r.baseline)
  const xs = ordered.map((_, i) => i + 1)
  const fx = (v: number) => {
    const r = ordered[Math.round(v) - 1]
    return r && Number.isInteger(v) ? md.format(new Date(r.at)) : ''
  }
  const p95 = [xs, ordered.map((r) => r.p95_ms), ordered.map(() => base?.p95_ms ?? NaN)]
  const tps = [xs, ordered.map((r) => r.rps), ordered.map(() => base?.rps ?? NaN)]
  return (
    <div className="trend">
      <div>
        <p className="card__sub">응답 시간 p95</p>
        <TimeSeriesChart data={p95} version={ordered.length} series={base ? P95 : P95.slice(0, 1)} formatX={fx} formatY={fmtMs} height={150} syncKey={syncKey} />
      </div>
      <div>
        <p className="card__sub">평균 TPS</p>
        <TimeSeriesChart data={tps} version={ordered.length} series={base ? TPS : TPS.slice(0, 1)} formatX={fx} formatY={fmtCompact} height={150} syncKey={syncKey} />
      </div>
    </div>
  )
}
