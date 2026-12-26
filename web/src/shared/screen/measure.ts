export interface Measured {
  series: string
  min: number
  max: number
  min_at_secs: number
  max_at_secs: number
}

/** x 가 [from, to] 안에 있는 점의 번호들. 하나도 없으면 가운데에서 가장 가까운 점 하나 */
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

/** 차트에 이미 그려진 값(엔진이 계산한 것)에서 구간의 가장 작은 값과 큰 값을 골라냅니다. 새로 계산하는 값은 없습니다. */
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

/** 순서는 무시하고 더해진 줄과 빠진 줄의 수 */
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
