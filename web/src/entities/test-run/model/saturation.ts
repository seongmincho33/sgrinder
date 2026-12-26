import type { MonitorSeries, Report } from '@/shared/api'

/** If CPU use stays at or above this (%), the agent is saturated and its measurements are hard to trust */
export const SATURATED_CPU = 90

export interface AgentSaturation {
  name: string
  peakCpu: number
  /** Number of samples at or above SATURATED_CPU */
  samplesOver: number
}

/** Peak CPU and number of saturated samples per agent. Returns only agents that were saturated for 3 samples or more */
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

/** Average time one iteration took in a finished run, in seconds. Little's law: average active vusers / iterations per second */
export function iterationSecs(r: Report): number | null {
  const tl = r.timeline.filter((t) => t.active_vusers > 0)
  if (!tl.length || r.iterations <= 0) return null
  const avgActive = tl.reduce((a, t) => a + t.active_vusers, 0) / tl.length
  const secs = r.counted_secs ?? r.duration_secs
  const perSec = secs > 0 ? r.iterations / secs : 0
  return perSec > 0 ? avgActive / perSec : null
}
