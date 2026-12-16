import { Link } from 'react-router'
import { StateIcon, Term } from '@/shared/ui'
import type { Verdict } from '../model/verdict'
import './verdict-banner.css'

const HEAD = {
  pass: '목표를 모두 지켰습니다',
  warn: '목표는 지켰지만 확인할 점이 있습니다',
  fail: '목표를 지키지 못했습니다',
} as const

/** 리포트·실시간 화면 맨 위의 판정. "그래서 괜찮은가?"에 먼저 답합니다. */
export function VerdictBanner({ verdict: v, live, cloneHref }: { verdict: Verdict; live?: boolean; cloneHref?: string }) {
  if (v.level === 'none') return null
  return (
    <section className={`verdict verdict--${v.level}`} aria-label="판정">
      <div className="verdict__head">
        <StateIcon kind={v.level === 'pass' ? 'check' : v.level === 'warn' ? 'pause' : 'x'} />
        <strong>
          {live ? '지금까지 ' : ''}
          {HEAD[v.level]}
        </strong>
      </div>
      <ul className="verdict__items">
        {v.items.map((i) => (
          <li key={i.key} className={i.ok ? 'ok' : i.severity}>
            <span className="verdict__label">{i.key === 'check' ? <Term id="check">check</Term> : i.label}</span>
            <span className="verdict__actual">{i.actual}</span>
            <span className="verdict__target">목표 {i.target}</span>
          </li>
        ))}
      </ul>
      {v.defaulted && (
        <p className="verdict__note">
          이 테스트에는 <Term id="slo">목표</Term>가 없어 기본값(에러율 1% 이하)으로 판정했습니다.
          {cloneHref && (
            <>
              {' '}
              <Link to={cloneHref}>목표를 정해서 다시 실행</Link>
            </>
          )}
        </p>
      )}
    </section>
  )
}
