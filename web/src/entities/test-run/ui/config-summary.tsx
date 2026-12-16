import type { TestConfig } from '@/shared/api'

/** 테스트 설정을 읽기 전용으로. */
export function ConfigSummary({ config: c, revision }: { config: TestConfig; revision?: number }) {
  const r = c.ramp_up
  const items: [string, string][] = [
    ['에이전트', `${c.agents}대${c.region ? ` (${c.region})` : ''}`],
    ['에이전트당 vuser', String(c.vusers_per_agent)],
    ['전체 vuser', String(c.agents * c.vusers_per_agent)],
    ['스크립트', `${c.script_path} @r${revision ?? c.script_revision ?? '최신'}`],
    ['종료 조건', c.threshold === 'duration' ? `시간 ${c.duration}` : `vuser당 ${c.iterations}회`],
    ['램프업', r.enabled ? `${r.initial}명 시작, ${r.interval}마다 +${r.step}명 (첫 대기 ${r.initial_sleep})` : '끔'],
    ['대상 호스트', c.target_hosts.length ? c.target_hosts.map((h) => (h.ip ? `${h.domain}=${h.ip}` : h.domain)).join(', ') : '-'],
    ['샘플링 간격', `${c.sampling_interval}초`],
    ['무시할 샘플', `${c.ignore_samples}개`],
    ['에이전트 순차 시작', c.safe_distribution ? '켬' : '끔'],
    ['에러가 많아도 계속', c.ignore_too_many_errors ? '켬' : '끔'],
    ['param', c.param || '-'],
    ['요청 타임아웃', c.timeout],
    ['graceful stop', c.graceful_stop],
    ['TLS 검증 생략', c.insecure ? '켬' : '끔'],
  ]
  return (
    <dl className="dl">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}
