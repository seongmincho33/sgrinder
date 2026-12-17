import type { ReactNode } from 'react'
import { Card, Stat } from './primitives'

export interface Kpi {
  label: ReactNode
  value: ReactNode
  hint?: ReactNode
  tone?: 'critical'
}

/** 판단에 꼭 필요한 숫자 4개는 크게, 나머지는 한 줄로 작게. */
export function KpiStrip({ main, more }: { main: Kpi[]; more: { label: ReactNode; value: ReactNode }[] }) {
  return (
    <div className="kpi">
      {main.length > 0 && (
        <div className="kpi__main">
          {main.map((k, i) => (
            <Card key={i}>
              <Stat label={k.label} value={k.value} hint={k.hint} tone={k.tone} />
            </Card>
          ))}
        </div>
      )}
      <dl className="kpi__more">
        {more.map((m, i) => (
          <div key={i}>
            <dt>{m.label}</dt>
            <dd>{m.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
