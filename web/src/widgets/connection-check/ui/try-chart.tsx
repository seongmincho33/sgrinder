import { useState } from 'react'
import type { ConnTry } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { fmtMs } from '@/shared/lib'
import { parts, problemTitle } from '../model/words'

const PARTS = [
  ['connect', 'conn.partConnect'],
  ['reply', 'conn.partReply'],
  ['rest', 'conn.partRest'],
] as const

/** One bar for each try, split into connecting, waiting and receiving. A failed try has a mark instead of a height */
export function TryChart({ tries, total }: { tries: ConnTry[]; total: number }) {
  const [at, setAt] = useState<number | null>(null)
  // Time-outs would flatten all others, so only tries that worked set the scale
  const top = Math.max(...tries.filter((t) => !t.code).map((t) => t.total_ms), 1)
  const anyFailed = tries.some((t) => t.code)
  const t = at === null ? undefined : tries[at]
  return (
    <figure className="conn-chart">
      <figcaption>
        <strong>{tx('conn.chart')}</strong>
        <ul className="conn-chart__legend">
          {PARTS.map(([p, label]) => <li key={p}><i className={`conn-part conn-part--${p}`} />{tx(label)}</li>)}
          {anyFailed && <li><i className="conn-chart__x">×</i>{tx('conn.failedTry')}</li>}
        </ul>
      </figcaption>
      <div className="conn-chart__plot" style={{ gap: total > 60 ? 0 : 2, maxWidth: Math.max(total, tries.length) * 26 }} onPointerLeave={() => setAt(null)} aria-hidden>
        <span className="conn-chart__top">{fmtMs(top)}</span>
        {Array.from({ length: Math.max(total, tries.length) }, (_, i) => {
          const x = tries[i]
          const p = x && parts(x)
          return (
            <div key={i} className={`conn-bar${i === at ? ' conn-bar--at' : ''}`} onPointerEnter={() => x && setAt(i)} onPointerDown={() => x && setAt(i)}>
              {x?.code ? (
                <span className="conn-bar__failed">{total <= 60 && '×'}</span>
              ) : (
                p && PARTS.toReversed().map(([k]) => <span key={k} className={`conn-part--${k}`} style={{ height: `${(p[k] / top) * 100}%` }} />)
              )}
            </div>
          )
        })}
      </div>
      <p className="conn-chart__read">
        {t && at !== null && (
          <>
            <strong>{tx('conn.tryN', { n: at + 1 })}: {t.code ? problemTitle(t.code) : fmtMs(t.total_ms)}</strong>
            {!t.code && PARTS.map(([k, label]) => ` · ${tx(label)} ${fmtMs(parts(t)[k])}`)}
            {t.address && ` · ${t.address}`}
          </>
        )}
      </p>
    </figure>
  )
}

const cell = (v: number | null) => (v === null ? '-' : fmtMs(v))

export function TryTable({ tries }: { tries: ConnTry[] }) {
  return (
    <details className="advanced">
      <summary>{tx('conn.table')}</summary>
      <div className="table-wrap conn-table">
        <table className="table">
          <thead>
            <tr>
              <th>#</th>
              <th>{tx('conn.time')}</th>
              <th>{tx('security.result')}</th>
              <th>{tx('conn.total')}</th>
              <th>{tx('conn.partName')} (DNS)</th>
              <th>{tx('conn.partConnect')} (TCP)</th>
              <th>{tx('conn.partTls')} (TLS)</th>
              <th>{tx('conn.partReply')} (TTFB)</th>
              <th>{tx('conn.rtt')} (RTT)</th>
              <th>{tx('conn.resent')}</th>
              <th>{tx('conn.http')}</th>
              <th>{tx('conn.ip')}</th>
            </tr>
          </thead>
          <tbody>
            {tries.map((t, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>{(t.at_ms / 1000).toFixed(1)} s</td>
                <td>{t.code ? problemTitle(t.code) : 'OK'}</td>
                <td>{fmtMs(t.total_ms)}</td>
                <td>{cell(t.name_ms)}</td>
                <td>{cell(t.connect_ms)}</td>
                <td>{cell(t.tls_ms)}</td>
                <td>{cell(t.reply_ms)}</td>
                <td>{cell(t.rtt_ms || null)}</td>
                <td>{t.resent ?? '-'}</td>
                <td>{t.status ?? '-'}</td>
                <td>{t.address ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}
