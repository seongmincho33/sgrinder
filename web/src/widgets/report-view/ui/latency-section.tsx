import { useState } from 'react'
import { LatencyHeatmap, PhaseBreakdown } from '@/entities/test-run'
import type { Report } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { Card } from '@/shared/ui'

/** For people who look for the bottleneck: in which step the time went, and when slow requests happened. */
export function LatencySection({ report: r }: { report: Report }) {
  const [name, setName] = useState('')
  const names = Object.entries(r.requests).filter(([, m]) => m.phases).sort((a, b) => b[1].count - a[1].count)
  const picked = r.requests[name] ?? r.total
  return (
    <>
      <Card
        data-ui="latency-phases"
        title={tx('latency.phasesTitle')}
        sub={tx('latency.phasesSub')}
        actions={names.length > 1 && (
          <select className="input" data-ui="latency-request" aria-label={tx('common.request2')} value={name} onChange={(e) => setName(e.target.value)}>
            <option value="">{tx('latency.all')}</option>
            {names.map(([n]) => <option key={n} value={n}>{n}</option>)}
          </select>
        )}
      >
        {picked.phases ? <PhaseBreakdown phases={picked.phases} count={picked.count} /> : <p className="card__sub">{tx('latency.notRecorded')}</p>}
      </Card>
      <Card data-ui="latency-heatmap" title={tx('latency.heatTitle')} sub={tx('latency.heatSub')}>
        {r.heatmap?.cells.length ? <LatencyHeatmap map={r.heatmap} /> : <p className="card__sub">{tx('latency.notRecorded')}</p>}
      </Card>
    </>
  )
}
