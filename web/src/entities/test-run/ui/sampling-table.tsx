import { Term } from '@/shared/ui'
import { fmtBytes, fmtCompact, fmtInt, fmtMs } from '@/shared/lib'
import type { SamplingRow } from '../model/sampling'

/** nGrinder 실행 화면의 샘플링 표: 테스트 ID, 이름, 성공, 에러, MTT, TPS, Peak TPS, MTTFB, 응답 바이트/초 */
export function SamplingTable({ rows }: { rows: SamplingRow[] }) {
  if (!rows.length) return <p className="card__sub">아직 요청이 없습니다.</p>
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th className="num">#</th>
            <th><Term id="request">요청</Term></th>
            <th className="num">성공</th>
            <th className="num"><Term id="error-kinds">에러</Term></th>
            <th className="num"><Term id="mtt">MTT</Term></th>
            <th className="num"><Term id="tps">TPS</Term></th>
            <th className="num"><Term id="peak-tps">Peak TPS</Term></th>
            <th className="num"><Term id="mttfb">MTTFB</Term></th>
            <th className="num"><Term id="bandwidth">응답 바이트/초</Term></th>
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
              <td className="num">{fmtMs(r.mttfb_ms)}</td>
              <td className="num">{fmtBytes(r.bytes_per_sec)}/s</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
