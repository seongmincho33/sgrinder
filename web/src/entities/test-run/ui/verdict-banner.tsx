import { Link } from 'react-router'
import { tr, tx } from '@/shared/i18n'
import { StateIcon, Term } from '@/shared/ui'
import type { Verdict } from '../model/verdict'
import './verdict-banner.css'

const HEAD = {
  pass: tx('testRun.allGoalsMet'),
  warn: tx('testRun.goalsMetButSomeThings'),
  fail: tx('testRun.goalsNotMet'),
} as const

/** Verdict at the top of the report and live screens. Answers "so, is it OK?" first. */
export function VerdictBanner({ verdict: v, live, cloneHref }: { verdict: Verdict; live?: boolean; cloneHref?: string }) {
  if (v.level === 'none') return null
  return (
    <section data-ui="verdict" className={`verdict verdict--${v.level}`} aria-label={tx('common.verdict')}>
      <div className="verdict__head">
        <StateIcon kind={v.level === 'pass' ? 'check' : v.level === 'warn' ? 'pause' : 'x'} />
        <strong>
          {live ? tx('testRun.soFar') : ''}
          {HEAD[v.level]}
        </strong>
      </div>
      <ul className="verdict__items">
        {v.items.map((i) => (
          <li key={i.key} data-ui={`verdict-${i.key}`} className={i.ok ? 'ok' : i.severity}>
            <span className="verdict__label">{i.key === 'check' ? <Term id="check">check</Term> : i.label}</span>
            <span className="verdict__actual">{i.actual}</span>
            <span className="verdict__target">{tx('testRun.goalTarget', { target: i.target })}</span>
          </li>
        ))}
      </ul>
      {v.defaulted && (
        <p className="verdict__note">{tr('testRun.thisTestHasNoSo', { term: <Term id="slo">{tx('common.goals')}</Term>, action: cloneHref && (
            <>
              {' '}
              <Link to={cloneHref}>{tx('testRun.setGoalsAndRunAgain')}</Link>
            </>
          ) })}</p>
      )}
    </section>
  )
}
