export interface Box {
  left: number
  top: number
  width: number
  height: number
}

const GAP = 8
const EDGE = 8

export const hit = (a: Box, b: Box) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height

/**
 * 말풍선 자리: 요소 바로 아래, 좁으면 위. 큰 요소면 안쪽 아래. 다른 말풍선과 겹치면 옆으로 비킵니다.
 * 요소가 화면 밖으로 스크롤되면 null (숨김).
 */
export function placeNotes(targets: (Box | null)[], sizes: { width: number; height: number }[], view: { width: number; height: number; top: number }, blocked: Box[] = []): ({ left: number; top: number } | null)[] {
  // blocked: 말풍선을 덮는 것 (도우미 패널)
  const placed: Box[] = [...blocked]
  return targets.map((t, i) => {
    if (!t || t.top + t.height < view.top || t.top > view.height) return null
    const { width, height } = sizes[i]
    const clampX = (x: number) => Math.max(EDGE, Math.min(x, view.width - width - EDGE))
    const clampY = (y: number) => Math.max(view.top + EDGE, Math.min(y, view.height - height - EDGE))
    const below = t.top + t.height + GAP
    const above = t.top - height - GAP
    const spots: [number, number][] = [
      [t.left, below],
      [t.left, above],
      [t.left + t.width + GAP, t.top],
      [t.left - width - GAP, t.top],
      [t.left + t.width - width, below],
      [t.left + t.width - width, above],
    ]
    const boxes = spots.map(([x, y]) => ({ left: clampX(x), top: clampY(y), width, height }))
    const free = (b: Box) => !placed.some((p) => hit(p, b))
    const best = boxes.find((b) => free(b) && !hit(b, t)) ?? boxes.find(free) ?? boxes[0]
    // 그래도 겹치면 먼저 놓인 말풍선 아래로
    for (let n = 0; n < placed.length && !free(best); n++) {
      const p = placed.find((x) => hit(x, best))!
      best.top = blocked.includes(p) ? p.top - height - GAP : p.top + p.height + GAP
    }
    placed.push(best)
    return { left: best.left, top: best.top }
  })
}
