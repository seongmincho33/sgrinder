import type { ReactNode } from 'react'
import type { TestConfig } from '@/shared/api'
import type { TermId } from '@/shared/glossary'
import { Term } from '@/shared/ui'

/** 테스트 설정을 읽기 전용으로. */
export function ConfigSummary({ config: c, revision }: { config: TestConfig; revision?: number }) {
  const r = c.ramp_up
  const items: [string, string, TermId?][] = [
    ['에이전트', `${c.agents}대${c.region ? ` (${c.region})` : ''}`, 'agent'],
    ['에이전트당 vuser', String(c.vusers_per_agent), 'vuser'],
    ['전체 vuser', String(c.agents * c.vusers_per_agent)],
    ['스크립트', `${c.script_path} @r${revision ?? c.script_revision ?? '최신'}`, 'script'],
    ['종료 조건', c.threshold === 'duration' ? `시간 ${c.duration}` : `vuser당 ${c.iterations}회`, 'threshold'],
    ['램프업', r.enabled ? `${r.initial}명 시작, ${r.interval}마다 +${r.step}명 (첫 대기 ${r.initial_sleep})` : '끔', 'ramp-up'],
    ['대상 호스트', c.target_hosts.length ? c.target_hosts.map((h) => (h.ip ? `${h.domain}=${h.ip}` : h.domain)).join(', ') : '-', 'target-host'],
    ['샘플링 간격', `${c.sampling_interval}초`, 'sampling-interval'],
    ['무시할 샘플', `${c.ignore_samples}개`, 'ignore-samples'],
    ['에이전트 순차 시작', c.safe_distribution ? '켬' : '끔', 'safe-distribution'],
    ['에러가 많아도 계속', c.ignore_too_many_errors ? '켬' : '끔', 'too-many-errors'],
    ['param', c.param || '-', 'param'],
    ['요청 타임아웃', c.timeout, 'timeout'],
    ['graceful stop', c.graceful_stop, 'graceful-stop'],
    ['TLS 검증 생략', c.insecure ? '켬' : '끔', 'insecure'],
  ]
  return (
    <dl className="dl">
      {items.map(([k, v, term]) => (
        <div key={k}>
          <dt>{term ? <Term id={term}>{k}</Term> : (k as ReactNode)}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}
