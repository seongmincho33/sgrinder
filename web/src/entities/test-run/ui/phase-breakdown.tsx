import type { PhaseGroup, PhaseName, PhaseReport } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { fmtInt, fmtMs, fmtPct, ratio } from '@/shared/lib'
import { Term } from '@/shared/ui'
import { PHASES, slowCause } from '../model/latency'
import './latency.css'

const NAME: Record<PhaseName, string> = {
  dns: tx('latency.dns'),
  tcp: tx('latency.tcp'),
  tls: tx('latency.tls'),
  wait: tx('latency.wait'),
  receive: tx('latency.receive'),
}
const NOTE: Record<PhaseName, string> = {
  dns: tx('latency.dnsNote'),
  tcp: tx('latency.tcpNote'),
  tls: tx('latency.tlsNote'),
  wait: tx('latency.waitNote'),
  receive: tx('latency.receiveNote'),
}
const ADVICE: Record<PhaseName, string> = {
  dns: tx('latency.dnsAdvice'),
  tcp: tx('latency.tcpAdvice'),
  tls: tx('latency.tlsAdvice'),
  wait: tx('latency.waitAdvice'),
  receive: tx('latency.receiveAdvice'),
}

/** Where the time of requests went: the average request next to the slowest 1%, and numbers for each step. */
export function PhaseBreakdown({ phases: p, count }: { phases: PhaseReport; count: number }) {
  const pct = fmtPct(ratio(p.slowest.requests, p.all.requests))
  const cause = slowCause(p)
  const missing = count - p.all.requests
  const slowIsAll = p.slowest.requests >= p.all.requests
  return (
    <div className="phases">
      <p className="latency__finding">
        {cause ? (
          <>
            <strong>{tx('latency.cause', { pct, extra: fmtMs(cause.extraMs), share: fmtPct(Math.round(cause.share * 100) / 100), phase: NAME[cause.phase] })}</strong>{' '}
            {ADVICE[cause.phase]}
          </>
        ) : (
          tx('latency.even')
        )}
      </p>
      <Bar label={tx('latency.all')} group={p.all} />
      {!slowIsAll && <Bar label={tx('latency.slowest', { pct, from: fmtMs(p.slowest.from_ms) })} group={p.slowest} />}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{tx('latency.step')}</th>
              <th className="num">{tx('latency.requests')}</th>
              <th className="num">{tx('latency.average')}</th>
              <th className="num"><Term id="p50">p50</Term></th>
              <th className="num"><Term id="p99">p99</Term></th>
              <th className="num">{tx('reportView.max')}</th>
            </tr>
          </thead>
          <tbody>
            {PHASES.map((name) => {
              const s = p.phases.find((x) => x.phase === name)
              const ms = (v: number) => (s?.count ? fmtMs(v) : '-')
              return (
                <tr key={name}>
                  <td>
                    <span className="phases__swatch" data-phase={name} />
                    {name === 'tls' ? <Term id="tls">{NAME[name]}</Term> : NAME[name]}
                    <div className="card__sub phases__note">{NOTE[name]}</div>
                  </td>
                  <td className="num">{fmtInt(s?.count ?? 0)}</td>
                  <td className="num">{ms(s?.mean_ms ?? 0)}</td>
                  <td className="num">{ms(s?.p50_ms ?? 0)}</td>
                  <td className="num">{ms(s?.p99_ms ?? 0)}</td>
                  <td className="num">{ms(s?.max_ms ?? 0)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="card__sub">
        {tx('latency.reuse', { connects: fmtInt(p.connects), total: fmtInt(p.all.requests) })} {tx('latency.noSum')}
        {missing > 0 && <> {tx('latency.missing', { n: missing })}</>}
      </p>
    </div>
  )
}

function Bar({ label, group: g }: { label: string; group: PhaseGroup }) {
  const parts = PHASES.map((name, i) => ({ name, ms: g.phase_ms[i], share: ratio(g.phase_ms[i], g.mean_ms) })).filter((x) => x.ms > 0)
  return (
    <div>
      <div className="phases__label">
        <span>{label}</span>
        <span className="card__sub">{tx('latency.groupMean', { time: fmtMs(g.mean_ms) })} · {tx('latency.nRequests', { n: fmtInt(g.requests) })}</span>
      </div>
      <div className="phases__bar">
        {parts.map((x) => (
          <div key={x.name} className="phases__part" style={{ flexGrow: x.share }} tabIndex={0} aria-label={`${NAME[x.name]}: ${fmtMs(x.ms)}, ${fmtPct(x.share)}`}>
            <div className="phases__fill" data-phase={x.name} />
            <div className="latency__tip" role="presentation">
              <strong>{fmtMs(x.ms)}</strong> · {fmtPct(x.share)}
              <div><span className="phases__swatch" data-phase={x.name} />{NAME[x.name]}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
