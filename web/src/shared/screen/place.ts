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
 * Position of a bubble: right below the element, or above if there is no room. Inside at the bottom for a large element. It moves aside if it would overlap another bubble.
 * null (hidden) when the element is scrolled off the screen.
 */
export function placeNotes(targets: (Box | null)[], sizes: { width: number; height: number }[], view: { width: number; height: number; top: number }, blocked: Box[] = []): ({ left: number; top: number } | null)[] {
  // blocked: something that covers bubbles (the assistant panel)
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
    // If it still overlaps, put it below the bubble that was placed first
    for (let n = 0; n < placed.length && !free(best); n++) {
      const p = placed.find((x) => hit(x, best))!
      best.top = blocked.includes(p) ? p.top - height - GAP : p.top + p.height + GAP
    }
    placed.push(best)
    return { left: best.left, top: best.top }
  })
}
