import type { MonitorSeries, Report } from '@/shared/api'

/** 이 CPU 사용률(%) 이상이 이어지면 에이전트가 포화라 측정값을 믿기 어렵다고 봄 */
export const SATURATED_CPU = 90

export interface AgentSaturation {
  name: string
  peakCpu: number
  /** SATURATED_CPU 이상이었던 샘플 수 */
  samplesOver: number
}

/** 에이전트별 CPU 최고치와 포화 샘플 수. 3샘플 이상 포화였던 에이전트만 돌려줌 */
export function agentSaturation(monitors: MonitorSeries[] | undefined, minSamples = 3): AgentSaturation[] {
  return (monitors ?? [])
    .filter((m) => m.kind === 'agent')
    .map((m) => ({
      name: m.name,
      peakCpu: Math.max(0, ...m.samples.map((s) => s.cpu_pct)),
      samplesOver: m.samples.filter((s) => s.cpu_pct >= SATURATED_CPU).length,
    }))
    .filter((a) => a.samplesOver >= minSamples)
}

/** 끝난 실행에서 반복 한 번에 걸린 평균 시간(초). 리틀의 법칙: 평균 활성 vuser / 초당 반복 */
export function iterationSecs(r: Report): number | null {
  const tl = r.timeline.filter((t) => t.active_vusers > 0)
  if (!tl.length || r.iterations <= 0 || r.duration_secs <= 0) return null
  const avgActive = tl.reduce((a, t) => a + t.active_vusers, 0) / tl.length
  const perSec = r.iterations / r.duration_secs
  return perSec > 0 ? avgActive / perSec : null
}
