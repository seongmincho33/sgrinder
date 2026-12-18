import { useState } from 'react'
import type { ErrorSample } from '@/shared/api'
import { Button, Term } from '@/shared/ui'
import { fmtBytes, fmtDateTime, fmtInt, fmtMs } from '@/shared/lib'
import { groupSamples, prettyBody, toCurl } from '../model/error-samples'

/**
 * 실패한 요청의 실제 요청·응답. 에러 종류별로 묶고, 묶음마다 최근 몇 건을 펼쳐 볼 수 있습니다.
 * 비밀값과 인증 헤더는 수집할 때 이미 가려져 있습니다.
 */
export function ErrorSampleList({ samples, empty }: { samples: ErrorSample[]; empty?: string }) {
  const groups = groupSamples(samples)
  const [open, setOpen] = useState<string | null>(null)
  if (!groups.length) return <p className="card__sub">{empty ?? '실패한 요청이 없습니다.'}</p>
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
              <span className="samples__n">{fmtInt(g.samples.length)}건 보관</span>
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
      /* 권한 없으면 무시 */
    }
  }
  return (
    <details className="sample">
      <summary>
        <span className="mono sample__line">
          {s.method} {s.url}
        </span>
        <span className="sample__meta">
          {s.status ? `HTTP ${s.status}` : '응답 없음'} · {fmtMs(s.duration_ms)} · vuser {s.vu} · {fmtDateTime(s.at_unix_ms)}
        </span>
      </summary>
      {s.detail && <p className="sample__detail">{s.detail}</p>}
      <div className="sample__cols">
        <section>
          <h4>요청 {s.request_bytes > 0 && <span className="card__sub">{fmtBytes(s.request_bytes)}</span>}</h4>
          <Headers h={s.request_headers} />
          {s.request_body && <pre className="sample__body">{prettyBody(s.request_body)}</pre>}
        </section>
        <section>
          <h4>
            응답 {s.status ? s.status : ''} {s.response_bytes > 0 && <span className="card__sub">{fmtBytes(s.response_bytes)}</span>}
          </h4>
          <Headers h={s.response_headers} />
          {s.response_body ? (
            <pre className="sample__body">{prettyBody(s.response_body)}</pre>
          ) : (
            <p className="card__sub">본문 없음</p>
          )}
          {s.response_bytes > s.response_body.length && (
            <p className="card__sub">앞 {fmtBytes(s.response_body.length)}만 보관했습니다.</p>
          )}
        </section>
      </div>
      <div className="toolbar">
        <Button size="sm" onClick={copy}>
          {copied ? '복사했습니다' : 'curl 명령으로 복사'}
        </Button>
        <span className="card__sub">
          <Term id="secret">비밀값</Term>과 인증 헤더는 •••• 로 가려져 있습니다
        </span>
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
