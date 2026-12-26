import type { Finding } from '@/entities/test-run'
import { tx } from '@/shared/i18n'
import { fmtClock, fmtCompact, fmtInt, fmtMs, fmtPct } from '@/shared/lib'

export interface FindingText {
  title: string
  /** Symptoms seen together, and measurements that hint at the cause */
  details: string[]
  time: string
}

export function findingText(f: Finding): FindingText {
  const details: string[] = []
  const at = fmtClock(f.from)
  let time = `${at} – ${fmtClock(f.to)}`
  let title: string
  if (f.kind === 'incident') {
    if (f.ongoing) time = tx('insight.since', { at })
    const parts = [
      f.errors && (f.errors.fromStart ? tx('insight.errorsFromStart', { peak: fmtPct(f.errors.peak) }) : tx('insight.errors', { peak: fmtPct(f.errors.peak) })),
      f.latency && tx('insight.latency', { base: fmtMs(f.latency.base), peak: fmtMs(f.latency.peak) }),
      f.tps && tx('insight.tps', { base: fmtCompact(f.tps.base), low: fmtCompact(f.tps.low) }),
    ].filter((x): x is string => !!x)
    title = parts[0]
    details.push(...parts.slice(1))
  } else if (f.kind === 'saturation') {
    title = tx('insight.saturation', { vusers: fmtInt(f.vusers), tps: fmtCompact(f.tps) })
    details.push(tx('insight.saturationDetail', { top: fmtInt(f.topVusers), before: fmtMs(f.p95Before), after: fmtMs(f.p95After) }))
  } else {
    title = tx('insight.drift', { before: fmtMs(f.p95Before), after: fmtMs(f.p95After) })
    details.push(tx('insight.driftDetail'))
  }
  const e = f.evidence
  if (e.failing) details.push(tx('insight.failing', { share: fmtPct(e.failing.share), name: e.failing.name }))
  if (e.errors) details.push(tx('insight.errorKinds', { list: e.errors.join(', ') }))
  if (e.slowest) details.push(tx('insight.slowest', { name: e.slowest.name, base: fmtMs(e.slowest.base), cur: fmtMs(e.slowest.cur) }))
  if (e.agent) details.push(tx('insight.agentBusy', { name: e.agent.name, pct: e.agent.cpu.toFixed(0) }))
  if (e.target) details.push(tx('insight.targetBusy', { name: e.target.name, pct: e.target.cpu.toFixed(0) }))
  return { title, details, time }
}

/** Question sent to the AI assistant when pressed. Includes the figures that were found */
export function askText(f: Finding): string {
  const t = findingText(f)
  return tx('insight.askWhy', { time: t.time, title: t.title })
}
