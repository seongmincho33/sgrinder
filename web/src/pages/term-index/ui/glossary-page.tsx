import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { tr, tx } from '@/shared/i18n'
import { CATEGORY_LABEL, TERMS, type GlossaryTerm, type TermCategory, type TermId } from '@/shared/glossary'
import { Card, Term, TermBody, useTermSettings } from '@/shared/ui'
import './glossary-page.css'

const ORDER: TermCategory[] = ['metric', 'load', 'error', 'component', 'script', 'monitoring']

/** All terms in one place. Underlined terms in the text can be hovered as well. */
export function GlossaryPage() {
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState(params.get('q') ?? '')
  const { enabled, setEnabled } = useTermSettings()
  const text = q.trim().toLowerCase()
  const entries = (Object.entries(TERMS) as [TermId, GlossaryTerm][]).filter(
    ([id, t]) => !text || `${id} ${t.title} ${t.summary} ${t.body}`.toLowerCase().includes(text),
  )
  return (
    <main className="page page--narrow">
      <div className="page__head">
        <h1>{tx('common.glossary')}</h1>
        <label className="checkbox">{tr('termIndex.showTermExplanationsOnPages', { input: <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> })}</label>
      </div>
      <Card>
        <p className="card__sub" style={{ marginTop: 0 }}>{tx('termIndex.hoverOverAnyTermWith')}</p>
        <input
          className="input"
          type="search"
          data-ui="glossary-search"
          style={{ width: '100%' }}
          placeholder={tx('termIndex.searchTermsForExampleResponse')}
          aria-label={tx('termIndex.searchTerms')}
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setParams(e.target.value ? { q: e.target.value } : {}, { replace: true })
          }}
        />
      </Card>
      {ORDER.map((cat) => {
        const list = entries.filter(([, t]) => t.category === cat)
        if (!list.length) return null
        return (
          <Card key={cat} title={tx(CATEGORY_LABEL[cat])}>
            <dl className="glossary">
              {list.map(([id, t]) => (
                <div key={id} id={id}>
                  <dt>
                    <Term id={id}>{t.title}</Term>
                  </dt>
                  <dd>
                    <p className="glossary__summary">{t.summary}</p>
                    <details>
                      <summary>{tx('common.details')}</summary>
                      <TermBody id={id} />
                    </details>
                  </dd>
                </div>
              ))}
            </dl>
          </Card>
        )
      })}
    </main>
  )
}
