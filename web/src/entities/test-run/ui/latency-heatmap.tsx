import { useMemo, useState, type PointerEvent } from 'react'
import type { Heatmap } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { fmtClock, fmtInt, fmtMs, fmtPct, ratio } from '@/shared/lib'
import { HEAT_STEPS, heatStep, latencyTicks, rowAt, slowStretch } from '../model/latency'
import './latency.css'

const HEIGHT = 260
const TIME_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 28800, 86400]

/** Requests by finishing time (across) and response time (up, logarithmic). One path per color step keeps the DOM small. */
export function LatencyHeatmap({ map: h }: { map: Heatmap }) {
  const rows = h.edges_ms.length - 1
  const end = h.until_secs[h.until_secs.length - 1]
  const start = (c: number) => (c ? h.until_secs[c - 1] : 0)
  const [at, setAt] = useState<{ col: number; row: number } | null>(null)
  const { paths, max, counts, total } = useMemo(() => {
    const max = Math.max(...h.cells.map((c) => c[2]))
    const paths = Array<string>(HEAT_STEPS).fill('')
    const counts = new Map<string, number>()
    for (const [c, r, n] of h.cells) {
      const x = c ? h.until_secs[c - 1] : 0
      paths[heatStep(n, max)] += `M${x} ${rows - r - 1}H${h.until_secs[c]}v1H${x}z`
      counts.set(`${c}/${r}`, n)
    }
    return { paths, max, counts, total: h.cells.reduce((a, c) => a + c[2], 0) }
  }, [h, rows])
  const slow = useMemo(() => slowStretch(h), [h])
  const byRow = useMemo(() => {
    const sums = Array<number>(rows).fill(0)
    for (const [, r, n] of h.cells) sums[r] += n
    return sums
  }, [h, rows])

  const move = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const secs = ((e.clientX - box.left) / box.width) * end
    const col = h.until_secs.findIndex((u) => secs < u)
    const row = rows - 1 - Math.floor(((e.clientY - box.top) / box.height) * rows)
    setAt(col < 0 || row < 0 || row >= rows ? null : { col, row })
  }
  const step = TIME_STEPS.find((s) => end / s <= 8) ?? 86400
  const times = Array.from({ length: Math.floor(end / step) + 1 }, (_, i) => i * step)
  const pct = slow && fmtPct(slow.share)
  const n = at ? (counts.get(`${at.col}/${at.row}`) ?? 0) : 0

  return (
    <div className="heat">
      {slow && (
        <p className="latency__finding">
          <strong>
            {slow.between
              ? tx('latency.clustered', { pct: pct!, from: fmtMs(slow.fromMs), start: fmtClock(slow.between[0]), end: fmtClock(Math.ceil(slow.between[1])) })
              : tx('latency.spread', { pct: pct!, from: fmtMs(slow.fromMs) })}
          </strong>
        </p>
      )}
      <div className="heat__plot" style={{ height: HEIGHT }}>
        {latencyTicks(h.edges_ms, 9).map((ms) => (
          <div key={ms} className="heat__y" style={{ bottom: `${(rowAt(h.edges_ms, ms) / rows) * 100}%` }}>
            <span>{ms >= 1000 ? `${ms / 1000} s` : `${ms} ms`}</span>
          </div>
        ))}
        <div className="heat__area" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
          <svg viewBox={`0 0 ${end} ${rows}`} preserveAspectRatio="none" role="img" aria-label={tx('latency.heatTitle')}>
            {paths.map((d, i) => d && <path key={i} d={d} className={`heat__s${i}`} />)}
          </svg>
          {at && (
            <>
              <div
                className="heat__cell"
                style={{
                  left: `${(start(at.col) / end) * 100}%`,
                  width: `${((h.until_secs[at.col] - start(at.col)) / end) * 100}%`,
                  bottom: `${(at.row / rows) * 100}%`,
                  height: `${100 / rows}%`,
                }}
              />
              <div
                className="latency__tip is-open"
                style={{ left: `${Math.min(88, Math.max(12, (start(at.col) / end) * 100))}%`, bottom: `calc(${((at.row + 1) / rows) * 100}% + 6px)` }}
              >
                <strong>{tx('latency.nRequests', { n: fmtInt(n) })}</strong>
                <div>{fmtMs(h.edges_ms[at.row])} – {fmtMs(h.edges_ms[at.row + 1])}</div>
                <div>{fmtClock(start(at.col))} – {fmtClock(h.until_secs[at.col])}</div>
              </div>
            </>
          )}
        </div>
        {times.map((s) => (
          <span key={s} className="heat__x" style={{ left: `calc(var(--heat-left) + (100% - var(--heat-left)) * ${s / end})` }}>{fmtClock(s)}</span>
        ))}
      </div>
      <div className="heat__legend card__sub">
        {tx('latency.legend')}
        <span>1</span>
        <span className="heat__scale">
          {paths.map((_, i) => <i key={i} className={`heat__s${i}`} />)}
        </span>
        <span>{fmtInt(max)}</span>
      </div>
      <details>
        <summary className="card__sub">{tx('testRun.viewAsTable')}</summary>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{tx('latency.range')}</th>
                <th className="num">{tx('latency.requests')}</th>
                <th className="num">{tx('latency.share')}</th>
              </tr>
            </thead>
            <tbody>
              {byRow.map((n, r) => ({ n, r })).filter((x) => x.n > 0).reverse().map(({ n, r }) => (
                <tr key={r}>
                  <td>{fmtMs(h.edges_ms[r])} – {fmtMs(h.edges_ms[r + 1])}</td>
                  <td className="num">{fmtInt(n)}</td>
                  <td className="num">{fmtPct(ratio(n, total))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}
