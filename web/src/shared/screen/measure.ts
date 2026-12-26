export interface Measured {
  series: string
  min: number
  max: number
  min_at_secs: number
  max_at_secs: number
}

/** Indexes of the points whose x is in [from, to]. If there are none, the one point closest to the middle */
export function indicesIn(xs: ArrayLike<number | null>, from: number, to: number): number[] {
  const inside: number[] = []
  let near = -1
  let best = Infinity
  const mid = (from + to) / 2
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i]
    if (x == null) continue
    if (x >= from && x <= to) inside.push(i)
    const d = Math.abs(x - mid)
    if (d < best) [best, near] = [d, i]
  }
  return inside.length ? inside : near >= 0 ? [near] : []
}

/** Picks the smallest and largest value of a stretch from what the chart already shows (calculated by the engine). It calculates no new values. */
export function measureRange(series: string[], data: ArrayLike<number | null>[], from: number, to: number): Measured[] {
  const xs = data[0] ?? []
  const idx = indicesIn(xs, from, to)
  const out: Measured[] = []
  series.forEach((name, s) => {
    const ys = data[s + 1]
    let m: Measured | null = null
    for (const i of idx) {
      const y = ys?.[i]
      if (y == null || Number.isNaN(y)) continue
      const x = xs[i]!
      if (!m) m = { series: name, min: y, max: y, min_at_secs: x, max_at_secs: x }
      if (y < m.min) [m.min, m.min_at_secs] = [y, x]
      if (y > m.max) [m.max, m.max_at_secs] = [y, x]
    }
    if (m) out.push(m)
  })
  return out
}

/** Number of lines added and removed, ignoring order */
export function lineDiff(before: string, after: string): { added: number; removed: number } {
  const count = new Map<string, number>()
  for (const l of after.split('\n')) count.set(l, (count.get(l) ?? 0) + 1)
  for (const l of before.split('\n')) count.set(l, (count.get(l) ?? 0) - 1)
  let [added, removed] = [0, 0]
  for (const n of count.values()) {
    if (n > 0) added += n
    else removed -= n
  }
  return { added, removed }
}
