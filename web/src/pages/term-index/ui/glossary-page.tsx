import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { TERMS, type GlossaryTerm, type TermId } from '@/shared/glossary'
import { Card, Term, TermBody, useTermSettings } from '@/shared/ui'
import './glossary-page.css'

const ORDER: GlossaryTerm['category'][] = ['지표', '부하 설정', '에러', '구성 요소', '스크립트', '모니터링']

/** 모든 용어를 한 곳에서. 본문의 밑줄 친 용어에도 마우스를 올려 보세요. */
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
        <h1>용어 사전</h1>
        <label className="checkbox">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          화면에서 용어 설명 보기
        </label>
      </div>
      <Card>
        <p className="card__sub" style={{ marginTop: 0 }}>
          화면의 점선 밑줄 용어에 마우스를 올리면 설명이 뜹니다. 잠시 그대로 두면(또는 클릭하면) 설명이 고정되고, 그 안의 밑줄 친 용어에 다시 올리면 더 깊이 들어갑니다. Esc 로 하나씩 닫습니다.
        </p>
        <input
          className="input"
          type="search"
          style={{ width: '100%' }}
          placeholder="용어 검색 (예: 응답 시간, 램프업)"
          aria-label="용어 검색"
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
          <Card key={cat} title={cat}>
            <dl className="glossary">
              {list.map(([id, t]) => (
                <div key={id} id={id}>
                  <dt>
                    <Term id={id}>{t.title}</Term>
                  </dt>
                  <dd>
                    <p className="glossary__summary">{t.summary}</p>
                    <details>
                      <summary>자세히</summary>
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
