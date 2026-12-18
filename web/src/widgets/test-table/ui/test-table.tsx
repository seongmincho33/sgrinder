import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { isActive, type TestListQuery, type TestRunSummary } from '@/shared/api'
import { explainFailure, StatusBadge, useTestList } from '@/entities/test-run'
import { DeleteTestsButton } from '@/features/delete-tests'
import { RunTestButton } from '@/features/start-test'
import { StopTestButton } from '@/features/stop-test'
import { Alert, Button, Empty, Term } from '@/shared/ui'
import { fmtClock, fmtCompact, fmtDateTime, fmtInt, fmtMs, fmtPct, ratio } from '@/shared/lib'

const PAGE = 15
const FILTERS = [
  ['all', '전체'],
  ['running', '실행 중'],
  ['ready', '준비됨'],
  ['scheduled', '예약'],
  ['done', '끝남'],
] as const

/** 테스트 목록: 검색, 태그, 실행 중/예약 필터, 선택 삭제, 실행 중 중지·예약 취소. */
export function TestTable() {
  const [q, setQ] = useState<TestListQuery>({ filter: 'all', page: 0, size: PAGE })
  const [text, setText] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [hidden, setHidden] = useState<string[] | null>(null)
  const { data, error, isPending } = useTestList(q)
  const search = useRef<HTMLInputElement>(null)
  // 입력을 멈추면 바로 검색 (버튼 없이)
  useEffect(() => {
    if ((q.q ?? '') === text) return
    const t = setTimeout(() => (setQ((cur) => ({ ...cur, page: 0, q: text })), setSelected(new Set())), 250)
    return () => clearTimeout(t)
  }, [text, q.q])
  // "/" 로 검색 칸으로
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !el.closest('input, textarea, select, [contenteditable]')) {
        e.preventDefault()
        search.current?.focus()
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  const items = (data?.items ?? []).filter((t) => !hidden?.includes(t.id))
  const set = (patch: Partial<TestListQuery>) => (setQ({ ...q, page: 0, ...patch }), setSelected(new Set()))
  const toggle = (id: string) => {
    const s = new Set(selected)
    if (s.has(id)) s.delete(id)
    else s.add(id)
    setSelected(s)
  }
  const nav = useNavigate()
  const comparable = items.filter((t) => selected.has(t.id) && t.summary)
  const canCompare = comparable.length >= 2 && comparable.length <= 4 && comparable.length === selected.size
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className="toolbar">
        <span className="search">
          <input
            ref={search}
            className="input"
            type="search"
            placeholder="이름, 설명, 스크립트 검색"
            aria-label="검색 (단축키 /)"
            aria-keyshortcuts="/"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {!text && <kbd aria-hidden>/</kbd>}
        </span>
        <select className="input" aria-label="태그" value={q.tag ?? ''} onChange={(e) => set({ tag: e.target.value || undefined })}>
          <option value="">모든 태그</option>
          {data?.tags.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        {FILTERS.map(([v, label]) => (
          <button key={v} type="button" className="chip" aria-pressed={q.filter === v} onClick={() => set({ filter: v })}>
            {label}
          </button>
        ))}
        <span style={{ marginLeft: 'auto' }} className="toolbar">
          {selected.size > 0 && (
            <Button
              size="sm"
              disabled={!canCompare}
              title={canCompare ? undefined : '끝난 테스트를 2~4개 고르세요'}
              onClick={() => nav(`/compare?ids=${comparable.map((t) => t.id).join(',')}`)}
            >
              비교{canCompare ? ` (${comparable.length})` : ''}
            </Button>
          )}
          {selected.size > 0 && !canCompare && <span className="card__sub">끝난 테스트 2~4개를 고르면 비교할 수 있습니다</span>}
          <DeleteTestsButton ids={[...selected]} onDone={() => setSelected(new Set())} onPending={setHidden} />
        </span>
      </div>

      {error ? (
        <Alert tone="critical">목록을 불러오지 못했습니다: {error.message}</Alert>
      ) : isPending ? (
        <Empty>불러오는 중…</Empty>
      ) : !items.length ? (
        <Empty>
          조건에 맞는 테스트가 없습니다. <Link to="/tests/new">새 테스트</Link>를 만들어 보세요.
        </Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    aria-label="모두 선택"
                    checked={items.length > 0 && items.every((t) => selected.has(t.id))}
                    onChange={(e) => setSelected(e.target.checked ? new Set(items.map((t) => t.id)) : new Set())}
                  />
                </th>
                <th>상태</th>
                <th>이름</th>
                <th><Term id="script">스크립트</Term></th>
                <th>시작</th>
                <th><Term id="threshold">종료 조건</Term></th>
                <th className="num"><Term id="vuser">vuser</Term></th>
                <th className="num"><Term id="tps">TPS</Term></th>
                <th className="num"><Term id="peak-tps">Peak TPS</Term></th>
                <th className="num"><Term id="mtt">MTT</Term></th>
                <th className="num"><Term id="error-rate">에러율</Term></th>
                <th className="num"><Term id="p95">p95</Term></th>
                <th className="num">실행 시간</th>
                <th className="row-actions">
                  <span className="sr-only">작업</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((t) => (
                <Row key={t.id} t={t} checked={selected.has(t.id)} onCheck={() => toggle(t.id)} onTag={(tag) => set({ tag })} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && data.total > PAGE && (
        <div className="pager">
          <span>
            {fmtInt(data.total)}개 중 {(q.page ?? 0) * PAGE + 1}–{Math.min(data.total, ((q.page ?? 0) + 1) * PAGE)}
          </span>
          <Button size="sm" disabled={!q.page} onClick={() => setQ({ ...q, page: (q.page ?? 0) - 1 })}>
            이전
          </Button>
          <Button size="sm" disabled={(q.page ?? 0) + 1 >= pages} onClick={() => setQ({ ...q, page: (q.page ?? 0) + 1 })}>
            다음
          </Button>
        </div>
      )}
    </div>
  )
}

function Row({ t, checked, onCheck, onTag }: { t: TestRunSummary; checked: boolean; onCheck(): void; onTag(tag: string): void }) {
  const s = t.summary
  const errRate = s ? ratio(s.errors, s.requests) : 0
  const c = t.config
  const when = t.status === 'scheduled' ? t.scheduled_at_unix_ms : (t.started_at_unix_ms ?? t.created_at_unix_ms)
  return (
    <tr>
      <td>
        <input type="checkbox" aria-label={`${t.name} 선택`} checked={checked} onChange={onCheck} />
      </td>
      <td>
        <StatusBadge status={t.status} />
        {s?.end_reason === 'slo_breach' && <div className="card__sub" title={s.abort_reason ?? undefined}>목표 초과로 자동 중지</div>}
      </td>
      <td style={{ whiteSpace: 'normal', minWidth: 200 }}>
        <div className="name-cell">
          <Link to={`/tests/${t.id}`}>{t.name}</Link>
          {t.baseline && (
            <span className="chip chip--baseline" title="이 스크립트의 기준 실행. 다른 실행의 리포트가 이 실행과 비교됩니다">
              ★ <Term id="baseline">기준</Term>
            </span>
          )}
          {t.tags.map((tag) => (
            <button key={tag} type="button" className="chip chip--tag" onClick={() => onTag(tag)} title={`${tag} 태그만 보기`}>
              {tag}
            </button>
          ))}
        </div>
        {t.status === 'failed' && t.error && (
          <div className="row-error" title={t.error}>
            {explainFailure(t.error)?.hint ?? t.error}
          </div>
        )}
      </td>
      <td className="mono nowrap">{t.script_path}</td>
      <td>
        {when ? fmtDateTime(when) : '-'}
        {t.status === 'scheduled' && <div className="card__sub">예약</div>}
        {t.status === 'ready' && <div className="card__sub">저장만 함</div>}
      </td>
      <td>{c.threshold === 'duration' ? c.duration : `${c.iterations}회`}</td>
      <td className="num">
        {c.load_model === 'rate' ? `초당 ${fmtCompact(c.rate ?? 0)}회` : fmtInt(c.agents * c.vusers_per_agent)}
        <div className="card__sub">
          {c.agents}×{c.vusers_per_agent}
        </div>
      </td>
      <td className="num">{s ? fmtCompact(s.rps) : '-'}</td>
      <td className="num">{s ? fmtCompact(s.peak_rps) : '-'}</td>
      <td className="num">{s ? fmtMs(s.mean_ms) : '-'}</td>
      <td className="num" style={errRate >= 0.01 ? { color: 'var(--critical-text)' } : undefined}>
        {s ? fmtPct(errRate) : '-'}
      </td>
      <td className="num">{s ? fmtMs(s.p95_ms) : '-'}</td>
      <td className="num">{s ? fmtClock(s.duration_secs) : '-'}</td>
      <td className="row-actions">
        {t.status === 'ready' && <RunTestButton id={t.id} size="sm" />}
        {(isActive(t.status) || t.status === 'scheduled') && (
          <StopTestButton id={t.id} scheduled={t.status === 'scheduled'} disabled={t.status === 'stopping'} size="sm" />
        )}
      </td>
    </tr>
  )
}
