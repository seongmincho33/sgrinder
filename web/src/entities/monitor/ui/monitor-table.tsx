import type { MonitorSeries } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { fmtBytes } from '@/shared/lib'

/** Latest values of agents and target servers (Agent / Target State on nGrinder's running screen). */
export function MonitorTable({ monitors, empty }: { monitors: MonitorSeries[]; empty: string }) {
  if (!monitors.length) return <p className="card__sub">{empty}</p>
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>{tx('common.name')}</th>
            <th>CPU</th>
            <th>{tx('common.memory')}</th>
            <th className="num">{tx('monitor.received')}</th>
            <th className="num">{tx('monitor.sent')}</th>
          </tr>
        </thead>
        <tbody>
          {monitors.map((m) => {
            const s = m.samples.at(-1)
            return (
              <tr key={m.kind + m.name}>
                <td>{m.name}</td>
                <td>{s ? <Meter pct={s.cpu_pct} label={`${Math.round(s.cpu_pct)}%`} /> : '-'}</td>
                <td>
                  {s ? (
                    <Meter
                      pct={(s.mem_used_bytes / s.mem_total_bytes) * 100}
                      label={`${fmtBytes(s.mem_used_bytes)} / ${fmtBytes(s.mem_total_bytes)}`}
                    />
                  ) : (
                    '-'
                  )}
                </td>
                <td className="num">{s ? `${fmtBytes(s.rx_bps)}/s` : '-'}</td>
                <td className="num">{s ? `${fmtBytes(s.tx_bps)}/s` : '-'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function Meter({ pct, label }: { pct: number; label: string }) {
  const p = Math.max(0, Math.min(100, pct))
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      <div className="meter" style={{ width: 80 }} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p)}>
        <div style={{ width: `${p}%`, background: p >= 85 ? 'var(--critical)' : undefined }} />
      </div>
      <span style={{ fontVariantNumeric: 'tabular-nums', fontSize: 12 }}>{label}</span>
    </div>
  )
}
