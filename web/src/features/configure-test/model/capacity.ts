import type { Agent, Report, TestConfig } from '@/shared/api'
import { agentSaturation, iterationSecs } from '@/entities/test-run'
import { tx } from '@/shared/i18n'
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
        text: tx('configureTest.vusersNeedAboutOfMemory', { name: a.name, vusers: fmtInt(c.vusers_per_agent), need: fmtBytes(needMb * 1024 ** 2), free: fmtBytes(freeMb * 1024 ** 2) }),
      })
      break
    }
  }

  // 이미 바쁜 에이전트
  const busy = picked.filter((a) => a.cpu_pct >= 50)
  if (busy.length)
    out.push({
      tone: 'warning',
      text: tx('configureTest.alreadyBusyBeforeTheTest', { list: busy.map((a) => `${a.name} CPU ${Math.round(a.cpu_pct)}%`).join(', ') }),
    })

  // 도착률: 에이전트 한 대가 감당할 초당 반복
  if (rateModel && c.rate) {
    const perAgent = c.rate / Math.max(1, c.agents)
    if (perAgent > RATE_PER_AGENT_LIMIT)
      out.push({
        tone: 'warning',
        text: tx('configureTest.eachAgentHasToStart', { rate: fmtInt(perAgent), agents: Math.ceil(c.rate / RATE_PER_AGENT_LIMIT) }),
      })
    const pool = c.agents * c.vusers_per_agent
    const it = prev ? iterationSecs(prev.report) : null
    if (it) {
      const need = Math.ceil(c.rate * it)
      const recommend = Math.ceil(need * 1.5)
      if (pool < need)
        out.push({
          tone: 'critical',
          text: tx('configureTest.inTheLastRunOne', { secs: it.toFixed(2), rate: fmtInt(c.rate), need: fmtInt(need), pool: fmtInt(pool), recommend: fmtInt(recommend) }),
        })
      else if (pool < recommend)
        out.push({
          tone: 'info',
          text: tx('configureTest.basedOnTheLastRun', { need: fmtInt(need), recommend: fmtInt(recommend) }),
        })
    } else {
      out.push({
        tone: 'info',
        text: tx('configureTest.vusersNeededIterationsPerSecond', { rate: fmtInt(c.rate), vusers: fmtInt(Math.ceil(c.rate * 0.5)) }),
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
          text: tx('configureTest.inTheLastRunAgent', { name: prev.name, peak: Math.round(peak), agents: Math.ceil((c.agents * peak) / 70) }),
        })
    }
  }

  if (c.vusers_per_agent > 20_000)
    out.push({ tone: 'warning', text: tx('configureTest.vusersPerAgentIsA', { n: fmtInt(c.vusers_per_agent) }) })
  return out
}
