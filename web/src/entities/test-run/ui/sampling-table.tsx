import { tx } from '@/shared/i18n'
import { Term } from '@/shared/ui'
import { fmtBytes, fmtCompact, fmtInt, fmtMs, fmtTtfb } from '@/shared/lib'
import type { SamplingRow } from '../model/sampling'

/** Sampling table of nGrinder's running screen: test ID, name, successes, errors, MTT, TPS, Peak TPS, MTTFB, response bytes/s */
export function SamplingTable({ rows }: { rows: SamplingRow[] }) {
  if (!rows.length) return <p className="card__sub">{tx('testRun.noRequestsYet')}</p>
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th className="num">#</th>
            <th><Term id="request">{tx('common.request2')}</Term></th>
            <th className="num">{tx('common.successful')}</th>
            <th className="num"><Term id="error-kinds">{tx('common.errors')}</Term></th>
            <th className="num"><Term id="mtt">MTT</Term></th>
            <th className="num"><Term id="tps">TPS</Term></th>
            <th className="num"><Term id="peak-tps">{tx('common.peakTps')}</Term></th>
            <th className="num"><Term id="mttfb">MTTFB</Term></th>
            <th className="num"><Term id="bandwidth">{tx('testRun.responseBytesS')}</Term></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.name}>
              <td className="num">{i + 1}</td>
              <td>{r.name}</td>
              <td className="num">{fmtInt(r.tests)}</td>
              <td className="num" style={r.errors ? { color: 'var(--critical-text)' } : undefined}>
                {fmtInt(r.errors)}
              </td>
              <td className="num">{fmtMs(r.mean_ms)}</td>
              <td className="num">{fmtCompact(r.tps)}</td>
              <td className="num">{r.peak_tps === null ? '-' : fmtCompact(r.peak_tps)}</td>
              <td className="num">{fmtTtfb(r.mttfb_ms)}</td>
              <td className="num">{fmtBytes(r.bytes_per_sec)}/s</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
