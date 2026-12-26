import { tx } from '@/shared/i18n'
import type { KpiDelta } from '../model/compare'
import { KPI_DEFS } from '../model/compare'
import { fmtCompact, fmtMs } from '@/shared/lib'

const fmt = (key: KpiDelta['key'], v: number) => {
  const unit = KPI_DEFS.find((d) => d.key === key)!.unit
  return unit === 'ms' ? fmtMs(v) : unit === 'pct' ? `${v.toFixed(2)}%` : fmtCompact(v)
}

const ARROW = { better: tx('testRun.better'), worse: tx('testRun.worse'), same: tx('testRun.same') } as const

/** 기준 실행 대비 핵심 수치 변화. 색만이 아니라 글자로도 좋아짐/나빠짐을 씁니다. */
export function CompareTable({ deltas, baseLabel, curLabel }: { deltas: KpiDelta[]; baseLabel: string; curLabel: string }) {
  return (
    <div className="table-wrap">
      <table className="table compare-table">
        <thead>
          <tr>
            <th>{tx('common.metric')}</th>
            <th className="num">{baseLabel}</th>
            <th className="num">{curLabel}</th>
            <th className="num">{tx('testRun.change')}</th>
            <th>{tx('testRun.verdict')}</th>
          </tr>
        </thead>
        <tbody>
          {deltas.map((d) => (
            <tr key={d.key}>
              <td>{d.label}</td>
              <td className="num">{fmt(d.key, d.base)}</td>
              <td className="num">{fmt(d.key, d.cur)}</td>
              <td className="num">
                {d.key === 'error_pct'
                  ? `${d.cur - d.base >= 0 ? '+' : ''}${(d.cur - d.base).toFixed(2)}%p`
                  : d.pct === null
                    ? '-'
                    : `${d.pct >= 0 ? '+' : ''}${d.pct.toFixed(1)}%`}
              </td>
              <td className={`compare-table__v is-${d.verdict}`}>{ARROW[d.verdict]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
