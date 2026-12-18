import type { Agent, Report, TestConfig } from '@/shared/api'
import { agentSaturation, iterationSecs } from '@/entities/test-run'
import { fmtBytes, fmtInt } from '@/shared/lib'

/** 엔진 실측: vuser 1만 명에 약 840MB → vuser 하나에 약 0.1MB, 프로세스 기본 60MB */
export const MB_PER_VUSER = 0.1
export const BASE_MB = 60
/** 4코어 VM 한 대에서 대기 없는 요청이 약 4.6만 건/초. 그 근처면 에이전트 CPU 가 먼저 한계 */
export const RATE_PER_AGENT_LIMIT = 30_000

export interface CapacityWarning {
  tone: 'critical' | 'warning' | 'info'
  text: string
}

export interface PreviousRun {
  name: string
  config: TestConfig
  report: Report
}

/**
 * 실행 전에 "이 설정이면 부하를 만드는 쪽이 먼저 한계"인지 어림합니다.
 * 에이전트가 포화되면 응답 시간이 서버 탓이 아닌데도 길게 나와 결과를 믿을 수 없게 됩니다.
 */
export function capacityWarnings(c: TestConfig, agents: Agent[] | undefined, prev?: PreviousRun | null): CapacityWarning[] {
  const out: CapacityWarning[] = []
  const candidates = (agents ?? []).filter((a) => a.approved && a.state === 'ready' && (!c.region || a.region === c.region))
  const picked = candidates.slice(0, Math.max(1, c.agents))
  const rateModel = c.load_model === 'rate'

  // 메모리
  const needMb = BASE_MB + c.vusers_per_agent * MB_PER_VUSER
  for (const a of picked) {
    if (!a.mem_total_bytes) continue
    const freeMb = (a.mem_total_bytes - a.mem_used_bytes) / 1024 ** 2
    if (needMb > freeMb * 0.8) {
      out.push({
        tone: 'critical',
        text: `${a.name}: vuser ${fmtInt(c.vusers_per_agent)}명에 메모리 약 ${fmtBytes(needMb * 1024 ** 2)}가 필요한데 남은 메모리는 ${fmtBytes(freeMb * 1024 ** 2)}입니다. 에이전트를 늘리고 에이전트당 vuser 를 줄이세요.`,
      })
      break
    }
  }

  // 이미 바쁜 에이전트
  const busy = picked.filter((a) => a.cpu_pct >= 50)
  if (busy.length)
    out.push({
      tone: 'warning',
      text: `${busy.map((a) => `${a.name} CPU ${Math.round(a.cpu_pct)}%`).join(', ')}: 테스트 전부터 바쁩니다. 다른 작업이 끝난 뒤 실행해야 측정이 정확합니다.`,
    })

  // 도착률: 에이전트 한 대가 감당할 초당 반복
  if (rateModel && c.rate) {
    const perAgent = c.rate / Math.max(1, c.agents)
    if (perAgent > RATE_PER_AGENT_LIMIT)
      out.push({
        tone: 'warning',
        text: `에이전트 한 대가 초당 ${fmtInt(perAgent)}번 반복을 시작해야 합니다. 요청이 가벼워도 CPU 가 먼저 한계에 닿기 쉬우니 에이전트를 ${Math.ceil(c.rate / RATE_PER_AGENT_LIMIT)}대 이상으로 늘리세요.`,
      })
    const pool = c.agents * c.vusers_per_agent
    const it = prev ? iterationSecs(prev.report) : null
    if (it) {
      const need = Math.ceil(c.rate * it)
      const recommend = Math.ceil(need * 1.5)
      if (pool < need)
        out.push({
          tone: 'critical',
          text: `직전 실행 기준 반복 한 번에 ${it.toFixed(2)}초 걸렸습니다. 초당 ${fmtInt(c.rate)}번이면 vuser 가 동시에 약 ${fmtInt(need)}명 필요한데 지금은 ${fmtInt(pool)}명이라 목표의 일부만 나갑니다. 전체 ${fmtInt(recommend)}명 정도로 늘리세요.`,
        })
      else if (pool < recommend)
        out.push({
          tone: 'info',
          text: `직전 실행 기준 필요한 vuser 는 약 ${fmtInt(need)}명입니다. 서버가 느려질 때를 대비해 ${fmtInt(recommend)}명 정도면 여유가 있습니다.`,
        })
    } else {
      out.push({
        tone: 'info',
        text: `필요한 vuser ≈ 초당 반복 × 반복 한 번 걸리는 시간(초). 반복이 0.5초면 초당 ${fmtInt(c.rate)}번에 약 ${fmtInt(Math.ceil(c.rate * 0.5))}명입니다. 모자라면 리포트에 "놓친 반복"으로 나옵니다.`,
      })
    }
  }

  // 지난 실행에서 에이전트가 포화
  if (prev) {
    const sat = agentSaturation(prev.report.monitors)
    if (sat.length) {
      const peak = Math.max(...sat.map((s) => s.peakCpu))
      const sameScale = prev.config.agents === c.agents && prev.config.vusers_per_agent <= c.vusers_per_agent
      if (sameScale)
        out.push({
          tone: 'warning',
          text: `지난 실행 "${prev.name}"에서 에이전트 CPU 가 ${Math.round(peak)}%까지 올라 측정이 왜곡됐을 수 있습니다. 에이전트를 ${Math.ceil((c.agents * peak) / 70)}대 이상으로 늘리는 것을 권합니다.`,
        })
    }
  }

  if (c.vusers_per_agent > 20_000)
    out.push({ tone: 'warning', text: `에이전트당 vuser ${fmtInt(c.vusers_per_agent)}명은 많습니다. 에이전트를 늘려 나누면 한 대가 포화될 위험이 줄어듭니다.` })
  return out
}
