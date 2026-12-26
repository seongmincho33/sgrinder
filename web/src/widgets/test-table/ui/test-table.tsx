import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { isActive, type TestListQuery, type TestRunSummary } from '@/shared/api'
import { explainFailure, StatusBadge, useTestList } from '@/entities/test-run'
import { DeleteTestsButton } from '@/features/delete-tests'
import { RunTestButton } from '@/features/start-test'
import { StopTestButton } from '@/features/stop-test'
import { serverText, tr, tx } from '@/shared/i18n'
import { Alert, Button, Empty, Term } from '@/shared/ui'
import { fmtClock, fmtCompact, fmtDateTime, fmtInt, fmtMs, fmtPct, ratio } from '@/shared/lib'

const PAGE = 15
const FILTERS = [
  ['all', tx('common.all')],
  ['running', tx('common.running')],
  ['ready', tx('common.ready')],
  ['scheduled', tx('common.scheduled')],
  ['done', tx('testTable.finished')],
] as const

/** List of tests: search, tags, running/scheduled filter, delete the selection, stop a run or cancel a schedule. */
export function TestTable() {
  const [q, setQ] = useState<TestListQuery>({ filter: 'all', page: 0, size: PAGE })
  const [text, setText] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [hidden, setHidden] = useState<string[] | null>(null)
  const { data, error, isPending } = useTestList(q)
  const search = useRef<HTMLInputElement>(null)
  // Search as soon as typing stops (no button)
  useEffect(() => {
    if ((q.q ?? '') === text) return
    const t = setTimeout(() => (setQ((cur) => ({ ...cur, page: 0, q: text })), setSelected(new Set())), 250)
    return () => clearTimeout(t)
  }, [text, q.q])
  // "/" jumps to the search box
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
            data-ui="list-search"
            placeholder={tx('testTable.searchNameDescriptionOrScript')}
            aria-label={tx('testTable.searchShortcut')}
            aria-keyshortcuts="/"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {!text && <kbd aria-hidden>/</kbd>}
        </span>
        <select className="input" data-ui="list-tag" aria-label={tx('common.tags')} value={q.tag ?? ''} onChange={(e) => set({ tag: e.target.value || undefined })}>
          <option value="">{tx('testTable.allTags')}</option>
          {data?.tags.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        {FILTERS.map(([v, label]) => (
          <button key={v} type="button" className="chip" data-ui={`list-filter-${v}`} data-ui-press aria-pressed={q.filter === v} onClick={() => set({ filter: v })}>
            {label}
          </button>
        ))}
        <span style={{ marginLeft: 'auto' }} className="toolbar">
          {selected.size > 0 && (
            <Button
              size="sm"
              data-ui="list-compare"
              data-ui-press
              disabled={!canCompare}
              title={canCompare ? undefined : tx('testTable.choose2To4Finished')}
              onClick={() => nav(`/compare?ids=${comparable.map((t) => t.id).join(',')}`)}
            >{tx('testTable.compareN', { n: canCompare ? ` (${comparable.length})` : '' })}</Button>
          )}
          {selected.size > 0 && !canCompare && <span className="card__sub">{tx('testTable.choose2To4Finished2')}</span>}
          <DeleteTestsButton ids={[...selected]} onDone={() => setSelected(new Set())} onPending={setHidden} />
        </span>
      </div>

      {error ? (
        <Alert tone="critical">{tx('testTable.couldntLoadTheList', { message: error.message })}</Alert>
      ) : isPending ? (
        <Empty>{tx('common.loading')}</Empty>
      ) : !items.length ? (
        <Empty>{tr('testTable.noTestsMatchCreateA', { link: <Link to="/tests/new">{tx('common.newTest')}</Link> })}</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    aria-label={tx('testTable.selectAll')}
                    checked={items.length > 0 && items.every((t) => selected.has(t.id))}
                    onChange={(e) => setSelected(e.target.checked ? new Set(items.map((t) => t.id)) : new Set())}
                  />
                </th>
                <th>{tx('common.status')}</th>
                <th>{tx('common.name')}</th>
                <th><Term id="script">{tx('common.script')}</Term></th>
                <th>{tx('testTable.start')}</th>
                <th><Term id="threshold">{tx('common.stopCondition')}</Term></th>
                <th className="num"><Term id="vuser">{tx('common.vusers')}</Term></th>
                <th className="num"><Term id="tps">TPS</Term></th>
                <th className="num"><Term id="peak-tps">{tx('common.peakTps')}</Term></th>
                <th className="num"><Term id="mtt">MTT</Term></th>
                <th className="num"><Term id="error-rate">{tx('common.errorRate')}</Term></th>
                <th className="num"><Term id="p95">p95</Term></th>
                <th className="num">{tx('common.duration')}</th>
                <th className="row-actions">
                  <span className="sr-only">{tx('testTable.actions')}</span>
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
          <span>{tx('testTable.fromToOfTotal', { total: fmtInt(data.total), from: (q.page ?? 0) * PAGE + 1, to: Math.min(data.total, ((q.page ?? 0) + 1) * PAGE) })}</span>
          <Button size="sm" data-ui="list-previous" data-ui-press disabled={!q.page} onClick={() => setQ({ ...q, page: (q.page ?? 0) - 1 })}>{tx('testTable.previous')}</Button>
          <Button size="sm" data-ui="list-next" data-ui-press disabled={(q.page ?? 0) + 1 >= pages} onClick={() => setQ({ ...q, page: (q.page ?? 0) + 1 })}>{tx('testTable.next')}</Button>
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
        <input type="checkbox" data-ui={`list-select:${t.id}`} aria-label={tx('common.selectName', { name: t.name })} checked={checked} onChange={onCheck} />
      </td>
      <td>
        <StatusBadge status={t.status} />
        {s?.end_reason === 'slo_breach' && <div className="card__sub" title={s.abort_reason ? serverText(s.abort_reason) : undefined}>{tx('testTable.stoppedAutomaticallyGoalMissed')}</div>}
        {s?.end_reason === 'too_many_errors' && <div className="card__sub">{tx('reportView.stoppedAutomaticallyTooManyErrors')}</div>}
      </td>
      <td style={{ whiteSpace: 'normal', minWidth: 200 }}>
        <div className="name-cell">
          <Link data-ui={`test:${t.id}`} to={`/tests/${t.id}`}>{t.name}</Link>
          {t.baseline && (
            <span className="chip chip--baseline" title={tx('testTable.thisScriptsBaselineRunReports')}>
              ★ <Term id="baseline">{tx('common.baseline')}</Term>
            </span>
          )}
          {t.tags.map((tag) => (
            <button key={tag} type="button" className="chip chip--tag" onClick={() => onTag(tag)} title={tx('testTable.showOnlyTheTag', { tag })}>
              {tag}
            </button>
          ))}
        </div>
        {t.status === 'failed' && t.error && (
          <div className="row-error" title={serverText(t.error)}>
            {explainFailure(t.error)?.hint ?? serverText(t.error)}
          </div>
        )}
      </td>
      <td className="mono nowrap">{t.script_path}</td>
      <td>
        {when ? fmtDateTime(when) : '-'}
        {t.status === 'scheduled' && <div className="card__sub">{tx('common.scheduled')}</div>}
        {t.status === 'ready' && <div className="card__sub">{tx('testTable.savedOnly')}</div>}
      </td>
      <td>{c.threshold === 'duration' ? c.duration : tx('common.nIterations', { n: c.iterations ?? 0 })}</td>
      <td className="num">
        {c.load_model === 'rate' ? tx('common.iterationsS', { rate: fmtCompact(c.rate ?? 0) }) : fmtInt(c.agents * c.vusers_per_agent)}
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
