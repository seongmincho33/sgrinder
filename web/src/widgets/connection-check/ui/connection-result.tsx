import { useState } from 'react'
import { ConnectionBadge } from '@/entities/connection'
import { askAssistant } from '@/features/assistant-chat'
import type { ConnectionCheck, ConnPath, ConnState, ConnView } from '@/shared/api'
import { languageCode, serverText, tx } from '@/shared/i18n'
import { fmtDateTime, fmtMs, isLoopback } from '@/shared/lib'
import { Alert, Button, Card, StateIcon, type StateIconKind } from '@/shared/ui'
import { askFor, differ, onlyBadAddress, problems, problemTitle, stageText, STEPS } from '../model/words'
import { TryChart, TryTable } from './try-chart'

const ICON: Record<ConnState, StateIconKind> = { ok: 'check', warn: 'dot', fail: 'x', unknown: 'hollow', skipped: 'hollow', not_reached: 'hollow' }

const NOTES = {
  docker_between: 'conn.dockerBetween',
  docker_host: 'conn.dockerHost',
  localhost_in_docker: 'conn.localhostInDocker',
} as const

/** What the agents saw, or how far they are */
export function ConnectionResult({ check: c }: { check: ConnectionCheck }) {
  const [picked, setPicked] = useState<string | null>(null)
  // Steps light up one after the other only for someone who watches the check
  const [live] = useState(c.status === 'running')
  const apart = differ(c.views)
  // Each agent looked at its own computer there, so the ones that differ say nothing about the way
  const own = !c.ip && isLoopback(c.url)
  const first = c.views.find((v) => v.verdict && (own && apart ? v.verdict !== 'fail' : v.verdict === 'fail'))
  const view = c.views.find((v) => v.agent_id === picked) ?? first ?? c.views[0]
  return (
    <div className="conn">
      {c.views.length > 1 && (
        <Card title={tx('conn.seenFrom')}>
          <div className="conn__views" role="tablist" aria-label={tx('conn.seenFrom')}>
            {c.views.map((v) => (
              <button key={v.agent_id} type="button" role="tab" className="conn__view" aria-selected={v === view} onClick={() => setPicked(v.agent_id)}>
                <strong>{v.agent}</strong>
                <span className="conn__dots" aria-hidden>
                  {STEPS.map((s, i) => <i key={s.step} className={`conn-dot conn-dot--${v.path?.stages[i]?.state ?? 'waiting'}`} />)}
                </span>
                <ConnectionBadge status={v.running ? 'running' : 'done'} verdict={v.verdict} />
              </button>
            ))}
          </div>
          {apart && <p>{tx(own ? 'conn.differLocalhost' : 'conn.differ', apart)}</p>}
        </Card>
      )}
      <ViewResult key={view.agent_id} view={view} check={c} live={live} />
    </div>
  )
}

function headline(v: ConnView) {
  if (v.running) return tx('conn.running')
  const i = v.verdict === 'fail' ? v.path!.stages.findIndex((s) => s.state === 'fail') : -1
  if (i >= 0) return tx('conn.failAt', { n: i + 1, step: tx(STEPS[i].name) })
  return v.verdict ? tx(`conn.${v.verdict}`) : tx('security.statusFailed')
}

function ViewResult({ view: v, check: c, live }: { view: ConnView; check: ConnectionCheck; live: boolean }) {
  const p = v.path
  // The note already says that it looked at its own container, so there is nothing to ask anyone
  const found = p && !p.notes.includes('localhost_in_docker') ? problems(p, v.agent) : []
  // A problem that came up only in the tries has no step of its own
  const only = (Object.entries(v.steady?.reasons ?? {}) as [(typeof found)[number]['code'], number][])
    .sort((a, b) => b[1] - a[1])
    .map(([code]) => code)
    .find((code) => !found.some((f) => f.code === code))
  const look = p?.stages.find((s) => s.code === 'look')
  const stuck = p ? p.stages.findIndex((s) => s.state === 'fail') : -1
  // A bad certificate stops a browser, but not this check
  const wentOn = stuck >= 0 && p!.stages.slice(stuck + 1).some((s) => s.state !== 'not_reached')
  return (
    <>
      <Card
        title={<span role="status">{headline(v)}</span>}
        sub={<>{v.agent} · {fmtDateTime(c.finished_at_unix_ms ?? c.started_at_unix_ms)}</>}
        data-ui="connection-path"
      >
        <div className="conn">
          {v.error && <Alert tone="warning">{serverText(v.error)}</Alert>}
          {p?.notes.map((n) => <Alert key={n} tone="info">{tx(NOTES[n])}</Alert>)}
          {p?.hops.map((h) => <p key={h.from} className="conn__hop">{tx('conn.hop', h)}</p>)}
          <Way path={p} running={v.running} live={live} />
          {p && found.map((f) => (
            <Explained key={f.step} title={`${tx(STEPS.find((s) => s.step === f.step)!.name)}: ${problemTitle(f.code)}`} why={f.why} ask={f.ask} detail={f.detail} />
          ))}
          {wentOn && <p className="card__sub">{tx('conn.wentOn')}</p>}
          {p && !v.running && only && !p.notes.includes('localhost_in_docker') && (
            <Explained title={`${tx('conn.stepSteady')}: ${problemTitle(only)}`} why={tx(`connCode.${only}.why`)} ask={askFor(only, p, v.agent)} detail={null} />
          )}
          {p && look && <p className="card__sub">{tx('conn.lookWhy', { what: p.seen.title ?? p.seen.text ?? tx('conn.lookNothing') })}</p>}
          {!v.running && p && <Button size="sm" variant="ghost" onClick={() => askAssistant({ text: tx('conn.askAi', { url: p.url }) })}>{tx('insight.askAi')}</Button>}
        </div>
      </Card>
      {v.steady && <SteadyCard view={v} asked={c.tries} />}
      {p && <Facts path={p} />}
    </>
  )
}

/** The five steps as a way from the agent to the page. After the step that fails, the way is broken */
function Way({ path, running, live }: { path: ConnPath | null; running: boolean; live: boolean }) {
  const n = path?.stages.length ?? 0
  return (
    <ol className={`way${live ? ' way--live' : ''}`}>
      {STEPS.map((s, i) => {
        const st = path?.stages[i]
        const state = st?.state ?? (running && i === n ? 'now' : 'waiting')
        return (
          <li key={s.step} className={`way__step way__step--${state}`}>
            <div className="way__mark" key={state} style={{ animationDelay: `${i * 180}ms` }}>
              {st ? <StateIcon kind={ICON[st.state]} /> : <span>{i + 1}</span>}
            </div>
            <div className="way__text">
              <strong>{tx(s.name)} <span className="conn-tech">{s.tech}</span></strong>
              <span className="way__out" key={state} style={{ animationDelay: `${i * 180}ms` }}>
                {st ? stageText(st) : state === 'now' ? tx('conn.waiting') : '\u00a0'}
                {st?.ms != null && st.state !== 'fail' && <small> {fmtMs(st.ms)}</small>}
                {s.step === 'answer' && path?.seen.status != null && <small> ({path.seen.status})</small>}
              </span>
              <p>{tx(s.about)}</p>
            </div>
          </li>
        )
      })}
    </ol>
  )
}

function Explained({ title, why, ask, detail }: { title: string; why: string; ask: string | null; detail: string | null }) {
  return (
    <section className="conn-why">
      <h3>{title}</h3>
      <p>{why}</p>
      {ask && <Ask text={ask} />}
      {detail && <code lang="en">{detail}</code>}
    </section>
  )
}

/** A question to send to whoever looks after the server */
function Ask({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {})
  return (
    <div className="conn-ask">
      <span className="card__sub">{tx('conn.askTitle')}</span>
      <blockquote>{text}</blockquote>
      {/* Browsers offer the clipboard only over HTTPS and on localhost */}
      {'clipboard' in navigator && <Button size="sm" onClick={copy}>{copied ? tx('mcpConnect.copied') : tx('mcpConnect.copy')}</Button>}
    </div>
  )
}

function SteadyCard({ view: v, asked }: { view: ConnView; asked: number }) {
  const s = v.steady!
  const reached = v.path?.seen.status != null
  const total = v.running && reached ? asked : s.tries
  const reasons = (Object.entries(s.reasons) as [Parameters<typeof problemTitle>[0], number][]).map(([c, n]) => `${problemTitle(c)} ${n}`).join(', ')
  const bad = onlyBadAddress(v.tries)
  const lines = v.running
    ? []
    : s.failed === s.tries
      ? [tx('conn.steadyDown', { n: s.tries })]
      : [
          s.failed > 0 && tx('conn.steadyFailed', { n: s.tries, failed: s.failed, reasons }),
          s.failed > 0 && (bad ? tx('conn.oneAddress', { address: bad }) : tx('conn.flakyWhy')),
          s.slow > 1 && tx('conn.unevenWhy', { n: s.tries, slow: s.slow }),
          !s.failed && s.slow < 2 && tx('conn.steadyAll', { n: s.tries }),
          !!s.resent && tx('conn.resentWhy', { n: s.resent }),
        ].filter((x) => x !== false)
  const facts: [string, string][] = [[tx('conn.worked'), `${s.tries - s.failed} / ${s.tries}`]]
  // With no try that worked there is no time to show
  if (s.median_ms !== null && s.slowest_ms !== null) {
    facts.push(
      [tx('conn.typical'), fmtMs(s.median_ms)],
      [tx('conn.slowest'), fmtMs(s.slowest_ms)],
      [tx('conn.resent'), s.resent === null ? tx('conn.resentUnknown') : String(s.resent)],
    )
  }
  return (
    <Card title={tx('conn.stepSteady')} sub={tx('conn.steadySub', { n: s.tries, total })} data-ui="connection-steady">
      <div className="conn">
        {lines.map((l) => <p key={l}>{l}</p>)}
        <dl className="conn-facts">{facts.map(([k, x]) => <div key={k}><dt>{k}</dt><dd>{x}</dd></div>)}</dl>
        {s.median_ms !== null && <TryChart tries={v.tries} total={total} />}
        <TryTable tries={v.tries} />
      </div>
    </Card>
  )
}

function Facts({ path: { seen } }: { path: ConnPath }) {
  const rows: [string, string | null][] = [
    [tx('conn.factAddresses'), seen.addresses.map(([a, c]) => (c && c !== 'ok' ? `${a} (${problemTitle(c as Parameters<typeof problemTitle>[0])})` : a)).join(', ') || null],
    [tx('conn.factFrom'), seen.from],
    [tx('conn.factTls'), seen.tls_version],
    [tx('conn.factCert'), seen.certificate && new Date(seen.certificate[1] * 1000).toLocaleDateString(languageCode())],
    [tx('conn.factServer'), seen.server],
    [tx('conn.factReuse'), seen.keeps_open === null ? null : tx(seen.keeps_open ? 'conn.reuseYes' : 'conn.reuseNo')],
  ]
  const known = rows.filter((r) => r[1])
  if (!known.length) return null
  return (
    <Card title={tx('conn.facts')}>
      <dl className="conn-facts">{known.map(([k, x]) => <div key={k}><dt>{k}</dt><dd>{x}</dd></div>)}</dl>
    </Card>
  )
}
