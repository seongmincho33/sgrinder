import type { Agent, Report, TestConfig } from '@/shared/api'
import { agentSaturation, iterationSecs } from '@/entities/test-run'
import { tx } from '@/shared/i18n'
import { fmtBytes, fmtInt } from '@/shared/lib'

/** Measured on the engine: about 840 MB for 10,000 vusers → about 0.1 MB per vuser, plus 60 MB for the process */
export const MB_PER_VUSER = 0.1
export const BASE_MB = 60
/** A 4-core VM sends about 46,000 requests/s without think time. Near that, the agent's CPU is the limit */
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
 * Estimates before a run whether the side that makes the load will hit its limit first with these settings.
 * When an agent is saturated, response times look long through no fault of the server, and the result cannot be trusted.
 */
export function capacityWarnings(c: TestConfig, agents: Agent[] | undefined, prev?: PreviousRun | null): CapacityWarning[] {
  const out: CapacityWarning[] = []
  const candidates = (agents ?? []).filter((a) => a.approved && a.state === 'ready' && (!c.region || a.region === c.region))
  const picked = candidates.slice(0, Math.max(1, c.agents))
  const rateModel = c.load_model === 'rate'

  // Memory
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

  // Agents that are already busy
  const busy = picked.filter((a) => a.cpu_pct >= 50)
  if (busy.length)
    out.push({
      tone: 'warning',
      text: tx('configureTest.alreadyBusyBeforeTheTest', { list: busy.map((a) => `${a.name} CPU ${Math.round(a.cpu_pct)}%`).join(', ') }),
    })

  // Arrival rate: iterations per second for one agent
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

  // Agents were saturated in an earlier run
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
