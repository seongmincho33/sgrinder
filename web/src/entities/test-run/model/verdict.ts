import { DEFAULT_SLO, type Slo } from '@/shared/api'
import { fmtCompact, fmtMs, fmtPct, ratio } from '@/shared/lib'

export interface VerdictInput {
  requests: number
  errors: number
  p95_ms: number
  /** 평균 TPS */
  rps: number
  checkPasses: number
  checkFails: number
}

export interface VerdictItem {
  key: 'error-rate' | 'p95' | 'tps' | 'check'
  label: string
  actual: string
  target: string
  ok: boolean
  /** 어겼을 때 실패인지, 주의인지 */
  severity: 'fail' | 'warn'
}

export interface Verdict {
  level: 'pass' | 'warn' | 'fail' | 'none'
  items: VerdictItem[]
  /** 테스트에 목표가 저장돼 있지 않아 기본값으로 판정했는지 */
  defaulted: boolean
}

/**
 * 목표(SLO)와 비교해 통과/주의/실패를 정합니다.
 * 목표를 어기면 실패, 목표는 지켰지만 check 가 일부 실패하면 주의.
 */
export function computeVerdict(v: VerdictInput, slo: Slo | undefined): Verdict {
  const s = slo ?? DEFAULT_SLO
  const items: VerdictItem[] = []
  if (v.requests <= 0) return { level: 'none', items, defaulted: !slo }
  const err = ratio(v.errors, v.requests)
  if (s.max_error_rate_pct != null) {
    items.push({
      key: 'error-rate',
      label: '에러율',
      actual: fmtPct(err),
      target: `≤ ${s.max_error_rate_pct}%`,
      ok: err * 100 <= s.max_error_rate_pct,
      severity: 'fail',
    })
  }
  if (s.max_p95_ms != null) {
    items.push({ key: 'p95', label: 'p95', actual: fmtMs(v.p95_ms), target: `≤ ${fmtMs(s.max_p95_ms)}`, ok: v.p95_ms <= s.max_p95_ms, severity: 'fail' })
  }
  if (s.min_tps != null) {
    items.push({ key: 'tps', label: '평균 TPS', actual: fmtCompact(v.rps), target: `≥ ${fmtCompact(s.min_tps)}`, ok: v.rps >= s.min_tps, severity: 'fail' })
  }
  const checks = v.checkPasses + v.checkFails
  if (checks > 0) {
    items.push({
      key: 'check',
      label: 'check 통과율',
      actual: fmtPct(ratio(v.checkPasses, checks)),
      target: '100%',
      ok: v.checkFails === 0,
      severity: 'warn',
    })
  }
  const failed = items.some((i) => !i.ok && i.severity === 'fail')
  const warned = items.some((i) => !i.ok && i.severity === 'warn')
  return { level: failed ? 'fail' : warned ? 'warn' : items.length ? 'pass' : 'none', items, defaulted: !slo }
}
