import { useSyncExternalStore } from 'react'
import { measureRange, type Measured } from './measure'
import { chartOf, isShown, openAround, waitForTarget } from './targets'

export interface PointRequest {
  /** data-ui name */
  target: string
  /** Short explanation next to the element. Without it, only an outline (when the explanation is already elsewhere) */
  note?: string
  /** For a chart: the stretch in elapsed seconds */
  from_secs?: number
  to_secs?: number
}

export interface Pointer {
  key: number
  target: string
  note?: string
  range?: { from: number; to: number }
  /** Engine measurements for a stretch of a chart, formatted for the screen */
  measured?: string[]
}

export interface PointResult {
  target: string
  ok: boolean
  error?: string
  measured?: Measured[]
}

let pointers: Pointer[] = []
let nextKey = 1
const subs = new Set<() => void>()
const emit = (next: Pointer[]) => {
  pointers = next
  subs.forEach((f) => f())
}
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f))

export const usePointers = () => useSyncExternalStore(subscribe, () => pointers)
export const clearPointers = () => void (pointers.length && emit([]))
export const removePointer = (key: number) => emit(pointers.filter((p) => p.key !== key))

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Not hidden by the fixed bar at the top or by the assistant panel, which shrinks to the lower part while pointing */
const MARGIN = { top: '110px', bottom: '270px' }

export function scrollTo(el: HTMLElement, block?: ScrollLogicalPosition) {
  el.style.scrollMarginTop = MARGIN.top
  // nearest is meant to keep the surroundings in view, so move less
  el.style.scrollMarginBottom = block === 'nearest' ? '160px' : MARGIN.bottom
  // Centering an element taller than the screen would cut off its top, so align it to the top
  const tall = el.getBoundingClientRect().height > innerHeight * 0.5
  el.scrollIntoView({ block: block ?? (tall ? 'start' : 'center'), behavior: reducedMotion() ? 'auto' : 'smooth' })
}

/**
 * Points at screen elements with an outline and a bubble. Clears what was pointed at before.
 * Skips what it cannot find and returns the reason. It disappears when the screen changes or Esc is pressed.
 * block: where to scroll it to. The middle by default (the top for large elements)
 */
export async function pointAt(items: PointRequest[], block?: ScrollLogicalPosition): Promise<PointResult[]> {
  const next: Pointer[] = []
  const out: PointResult[] = []
  let first: HTMLElement | null = null
  for (const it of items) {
    const el = await waitForTarget(it.target)
    if (!el || !isShown(el)) {
      out.push({ target: it.target, ok: false, error: 'Not on the screen right now. Read the screen for the available ids' })
      continue
    }
    const p: Pointer = { key: nextKey++, target: it.target, note: it.note }
    const r: PointResult = { target: it.target, ok: true }
    const from = it.from_secs ?? it.to_secs
    if (from != null) {
      const chart = chartOf(el)
      const xs = chart?.data()[0]
      if (!chart || !xs?.length) {
        out.push({ target: it.target, ok: false, error: 'Not a chart with data, so a time range cannot be marked' })
        continue
      }
      const a = Math.min(from, it.to_secs ?? from)
      const b = Math.max(from, it.to_secs ?? from)
      const [lo, hi] = [xs[0]!, xs[xs.length - 1]!]
      if (b < lo || a > hi) {
        out.push({ target: it.target, ok: false, error: `The chart covers ${lo} to ${hi} seconds` })
        continue
      }
      p.range = { from: Math.max(a, lo), to: Math.min(b, hi) }
      chart.reveal(p.range.from, p.range.to)
      r.measured = measureRange(chart.series, chart.data(), p.range.from, p.range.to)
      p.measured = r.measured.slice(0, 3).map((m) => {
        const [min, max] = [chart.formatY(m.min), chart.formatY(m.max)]
        return `${m.series} ${min === max ? max : `${min} – ${max}`}`
      })
    }
    openAround(el)
    first ??= el
    next.push(p)
    out.push(r)
  }
  emit(next)
  if (first) scrollTo(first, block)
  return out
}
