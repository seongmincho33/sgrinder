import { useSyncExternalStore } from 'react'
import { measureRange, type Measured } from './measure'
import { chartOf, isShown, openAround, waitForTarget } from './targets'

export interface PointRequest {
  /** data-ui 이름 */
  target: string
  /** 요소 옆에 붙는 짧은 설명. 없으면 테두리만 (설명이 이미 다른 곳에 있을 때) */
  note?: string
  /** 차트일 때: 경과 초 구간 */
  from_secs?: number
  to_secs?: number
}

export interface Pointer {
  key: number
  target: string
  note?: string
  range?: { from: number; to: number }
  /** 차트 구간의 엔진 측정값을 화면 표기로 */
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

/** 머리의 고정 막대와, 짚는 동안 아래쪽에 줄어드는 도우미 패널에 가리지 않게 */
const MARGIN = { top: '110px', bottom: '270px' }

export function scrollTo(el: HTMLElement, block?: ScrollLogicalPosition) {
  el.style.scrollMarginTop = MARGIN.top
  // nearest 는 주변 내용을 남기려는 것이므로 덜 움직임
  el.style.scrollMarginBottom = block === 'nearest' ? '160px' : MARGIN.bottom
  // 화면보다 큰 요소는 가운데로 맞추면 머리가 잘리므로 위에 맞춤
  const tall = el.getBoundingClientRect().height > innerHeight * 0.5
  el.scrollIntoView({ block: block ?? (tall ? 'start' : 'center'), behavior: reducedMotion() ? 'auto' : 'smooth' })
}

/**
 * 화면 요소를 테두리와 말풍선으로 짚습니다. 앞서 짚은 것은 지웁니다.
 * 찾지 못한 것은 건너뛰고 이유를 돌려줍니다. 화면을 옮기거나 Esc 를 누르면 사라집니다.
 * block: 스크롤을 맞출 자리. 기본은 가운데 (큰 요소는 위)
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
