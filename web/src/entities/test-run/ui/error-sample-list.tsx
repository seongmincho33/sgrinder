import { useState } from 'react'
import type { ErrorSample } from '@/shared/api'
import { tr, tx } from '@/shared/i18n'
import { Button, Term } from '@/shared/ui'
import { fmtBytes, fmtDateTime, fmtInt, fmtMs } from '@/shared/lib'
import { groupSamples, prettyBody, toCurl } from '../model/error-samples'

/**
 * Actual requests and responses that failed. Grouped by kind of error, with the latest few in each group to expand.
 * Secrets and authentication headers were already masked when they were collected.
 */
export function ErrorSampleList({ samples, empty }: { samples: ErrorSample[]; empty?: string }) {
  const groups = groupSamples(samples)
  const [open, setOpen] = useState<string | null>(null)
  if (!groups.length) return <p className="card__sub">{empty ?? tx('common.noFailedRequests')}</p>
  return (
    <ul className="samples">
      {groups.map((g, gi) => {
        const isOpen = open === g.key || (open === null && gi === 0)
        return (
          <li key={g.key} className="samples__group">
            <button
              type="button"
              className="samples__head"
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? '' : g.key)}
            >
              <span className="samples__caret" aria-hidden>{isOpen ? '▾' : '▸'}</span>
              <strong className="samples__err">{g.error}</strong>
              <span className="mono">{g.name}</span>
              <span className="samples__n">{tx('testRun.nKept', { n: fmtInt(g.samples.length) })}</span>
            </button>
            {isOpen && (
              <div className="samples__body">
                {[...g.samples].reverse().map((s, i) => (
                  <Sample key={i} s={s} />
                ))}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function Sample({ s }: { s: ErrorSample }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(toCurl(s))
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* ignore when not permitted */
    }
  }
  return (
    <details className="sample">
      <summary>
        <span className="mono sample__line">
          {s.method} {s.url}
        </span>
        <span className="sample__meta">
          {s.status ? `HTTP ${s.status}` : tx('common.noResponse')} · {fmtMs(s.duration_ms)} · vuser {s.vu} · {fmtDateTime(s.at_unix_ms)}
        </span>
      </summary>
      {s.detail && <p className="sample__detail">{s.detail}</p>}
      <div className="sample__cols">
        <section>
          <h4>{tr('testRun.requestSize', { size: s.request_bytes > 0 && <span className="card__sub">{fmtBytes(s.request_bytes)}</span> })}</h4>
          <Headers h={s.request_headers} />
          {s.request_body && <pre className="sample__body">{prettyBody(s.request_body)}</pre>}
        </section>
        <section>
          <h4>{tr('testRun.responseStatusSize', { status: s.status ? s.status : '', size: s.response_bytes > 0 && <span className="card__sub">{fmtBytes(s.response_bytes)}</span> })}</h4>
          <Headers h={s.response_headers} />
          {s.response_body ? (
            <pre className="sample__body">{prettyBody(s.response_body)}</pre>
          ) : (
            <p className="card__sub">{tx('testRun.noBody')}</p>
          )}
          {s.response_bytes > s.response_body.length && (
            <p className="card__sub">{tx('testRun.onlyTheFirstWasKept', { size: fmtBytes(s.response_body.length) })}</p>
          )}
        </section>
      </div>
      <div className="toolbar">
        <Button size="sm" onClick={copy}>
          {copied ? tx('testRun.copied') : tx('testRun.copyAsCurl')}
        </Button>
        <span className="card__sub">{tr('testRun.andAuthHeadersAreMasked', { term: <Term id="secret">{tx('testRun.secrets')}</Term> })}</span>
      </div>
    </details>
  )
}

function Headers({ h }: { h: [string, string][] }) {
  if (!h.length) return null
  return (
    <dl className="sample__headers">
      {h.map(([k, v], i) => (
        <div key={i}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}
