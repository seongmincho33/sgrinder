import type { Heatmap, PhaseName, PhaseReport } from '@/shared/api'

/** In the order of `phase_ms` */
export const PHASES: PhaseName[] = ['dns', 'tcp', 'tls', 'wait', 'receive']

/** Which step made the slowest requests slower than the average one. null if they were not slower. */
export function slowCause(p: PhaseReport): { phase: PhaseName; extraMs: number; share: number } | null {
  const extra = p.slowest.mean_ms - p.all.mean_ms
  // Less than a tenth more is no reason to look for a culprit
  if (!p.all.requests || p.slowest.requests >= p.all.requests || extra <= p.all.mean_ms * 0.1) return null
  const grown = PHASES.map((_, i) => p.slowest.phase_ms[i] - p.all.phase_ms[i])
  const i = grown.indexOf(Math.max(...grown))
  // A step can grow by more than the whole when another one shrinks
  return { phase: PHASES[i], extraMs: extra, share: Math.min(1, grown[i] / extra) }
}

export interface SlowStretch {
  /** Part of all requests that count as slow here */
  share: number
  fromMs: number
  /** The shortest stretch with half of them, if it is short. null: spread over the test */
  between: [number, number] | null
}

/**
 * When the slowest 1% finished. Rows are never cut, so it can be a little more than 1%.
 * null when there is nothing to say: too few requests, or nearly all took the same time.
 */
export function slowStretch(h: Heatmap): SlowStretch | null {
  const rows = h.edges_ms.length - 1
  const cols = h.until_secs.length
  const byRow = Array<number>(rows).fill(0)
  for (const [, r, n] of h.cells) byRow[r] += n
  const total = byRow.reduce((a, b) => a + b, 0)
  let from = rows
  let slow = 0
  while (from > 0 && slow < total * 0.01) slow += byRow[--from]
  if (slow < 10 || slow > total * 0.1) return null
  const byCol = Array<number>(cols).fill(0)
  for (const [c, r, n] of h.cells) if (r >= from) byCol[c] += n
  const start = (c: number) => (c ? h.until_secs[c - 1] : 0)
  let best: [number, number] = [0, h.until_secs[cols - 1]]
  let sum = 0
  for (let a = 0, b = 0; b < cols; b++) {
    sum += byCol[b]
    while (sum - byCol[a] >= slow / 2) sum -= byCol[a++]
    if (sum >= slow / 2 && h.until_secs[b] - start(a) < best[1] - best[0]) best = [start(a), h.until_secs[b]]
  }
  const short = best[1] - best[0] <= h.until_secs[cols - 1] / 4
  return { share: slow / total, fromMs: h.edges_ms[from], between: short ? best : null }
}

export const HEAT_STEPS = 6

/** Color step of a count, 0 to HEAT_STEPS - 1. Logarithmic: a single slow request must be visible next to thousands. */
export const heatStep = (n: number, max: number) =>
  max <= 1 ? HEAT_STEPS - 1 : Math.min(HEAT_STEPS - 1, Math.floor((Math.log(n) / Math.log(max)) * HEAT_STEPS))

/** Position of a latency on the vertical axis, in rows from the bottom. Rows are of equal height. */
export function rowAt(edges: number[], ms: number): number {
  let i = 0
  while (i < edges.length - 2 && ms >= edges[i + 1]) i++
  return i + (ms - edges[i]) / (edges[i + 1] - edges[i])
}

/** Round latencies for the axis: 1, 2, 5, 10 …, fewer when they would not fit */
export function latencyTicks(edges: number[], max: number): number[] {
  const [lo, hi] = [edges[0], edges[edges.length - 1]]
  for (const steps of [[1, 2, 5], [1, 3], [1]]) {
    const ticks: number[] = []
    for (let e = -3; e <= 7; e++) for (const s of steps) ticks.push(Number((s * 10 ** e).toPrecision(1)))
    const fit = ticks.filter((t) => t >= lo && t <= hi)
    if (fit.length <= max || steps.length === 1) return fit
  }
  return []
}
