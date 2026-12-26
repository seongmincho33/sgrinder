/**
 * AI 도우미와 튜토리얼이 가리키고 바꿀 수 있는 화면 요소.
 *
 * 요소에 `data-ui="이름"` 을 달면 목록에 나타납니다. 이름을 단 것만 보이고, 그중에서도:
 * - 입력칸은 값을 바꿀 수 있습니다.
 * - 버튼은 `data-ui-press` 가 있어야 대신 누를 수 있습니다. 없으면 짚어 주기만 합니다.
 *   부하를 쏘거나, 스크립트를 저장하거나, 지우는 버튼에는 절대 달지 않습니다.
 * - `data-ui-secret` 이 있거나 password 칸이면 값을 읽지 않습니다.
 */
export type TargetKind = 'text' | 'number' | 'select' | 'checkbox' | 'radio' | 'editor' | 'button' | 'link' | 'chart' | 'area'

export interface TargetInfo {
  id: string
  kind: TargetKind
  label: string
  value?: string
  options?: string[]
  disabled?: true
  /** 접힌 "고급" 같은 곳 안에 있음. 짚거나 바꾸면 저절로 펼쳐짐 */
  collapsed?: true
  /** 사람만 누를 수 있는 버튼 */
  person_only?: true
  error?: string
  href?: string
  chart?: { series: string[]; from_secs: number; to_secs: number }
}

export interface EditorHandle {
  get(): string
  set(v: string): void
  readOnly: boolean
}

export interface ChartHandle {
  series: string[]
  /** [x, y1, y2 …] */
  data(): ArrayLike<number | null>[]
  formatX(v: number): string
  formatY(v: number): string
  /** 구간이 확대 범위 밖이면 전체 보기로 */
  reveal(from: number, to: number): void
  /** 화면(뷰포트) 좌표 */
  rect(from: number, to: number): { left: number; top: number; width: number; height: number } | null
}

const editors = new WeakMap<Element, EditorHandle>()
const charts = new WeakMap<Element, ChartHandle>()
export const registerEditor = (el: Element, h: EditorHandle) => void editors.set(el, h)
export const registerChart = (el: Element, h: ChartHandle) => void charts.set(el, h)
export const editorOf = (el: Element) => editors.get(el)
export const chartOf = (el: Element) => charts.get(el)

export const HIDDEN_VALUE = '(hidden)'
const MAX_VALUE = 300
const MAX_OPTIONS = 40

/** 접힌 details 안(제목 줄은 제외) */
function closedDetails(el: Element): HTMLDetailsElement | null {
  const d = el.closest<HTMLDetailsElement>('details:not([open])')
  return d && !el.closest('summary') ? d : null
}

export function isShown(el: Element): boolean {
  const d = closedDetails(el)
  return (d ?? el).checkVisibility()
}

export function openAround(el: Element) {
  for (let d = closedDetails(el); d; d = closedDetails(el)) d.open = true
}

export function findTarget(id: string): HTMLElement | null {
  const all = [...document.querySelectorAll<HTMLElement>(`[data-ui="${CSS.escape(id)}"]`)]
  return all.find(isShown) ?? null
}

/** 화면이 바뀌는 중이면 나타날 때까지 잠깐 기다림 */
export async function waitForTarget(id: string, ms = 600): Promise<HTMLElement | null> {
  const until = Date.now() + ms
  for (;;) {
    const el = findTarget(id)
    if (el || Date.now() > until) return el
    await sleep(30)
  }
}

/** 백그라운드 탭에서도 멈추지 않도록 requestAnimationFrame 대신 타이머 */
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()

export function kindOf(el: Element): TargetKind {
  if (charts.has(el)) return 'chart'
  if (editors.has(el)) return 'editor'
  if (el instanceof HTMLSelectElement) return 'select'
  if (el instanceof HTMLTextAreaElement) return 'text'
  if (el instanceof HTMLInputElement) {
    if (el.type === 'checkbox' || el.type === 'radio' || el.type === 'number') return el.type
    return el.type === 'file' ? 'button' : 'text'
  }
  if (el instanceof HTMLButtonElement) return 'button'
  return el instanceof HTMLAnchorElement ? 'link' : 'area'
}

export function labelOf(el: HTMLElement): string {
  const aria = clean(el.getAttribute('aria-label'))
  if (aria) return aria
  const lb = (el as HTMLInputElement).labels?.[0]
  if (lb) {
    const head = lb.querySelector('.field__label')
    if (head) return clean(head.textContent)
    // 설명이 딸린 선택지는 제목만
    const strong = lb.querySelector('strong')
    if (strong) return clean(strong.textContent)
    const c = lb.cloneNode(true) as HTMLElement
    c.querySelectorAll('input, select, textarea').forEach((x) => x.remove())
    return clean(c.textContent).slice(0, 120)
  }
  const kind = kindOf(el)
  if (kind === 'button' || kind === 'link') return clean(el.textContent).slice(0, 120)
  const title = el.querySelector('.card__title, .chart-title') ?? el.closest('.card')?.querySelector('.card__title')
  // 요청별 차트처럼 카드 하나에 차트가 여럿이면 바로 앞 제목이 더 정확함
  const near = el.previousElementSibling?.matches('.chart-title, .card__sub') ? el.previousElementSibling : null
  return clean((near ?? title)?.textContent).slice(0, 120) || clean(el.textContent).slice(0, 120)
}

export const isSecret = (el: Element) => (el instanceof HTMLInputElement && el.type === 'password') || !!el.closest('[data-ui-secret]')

export const isPressable = (el: Element) => kindOf(el) === 'link' || (el instanceof HTMLButtonElement && el.hasAttribute('data-ui-press'))

/** 지금 값. 비밀값도 그대로 돌려주므로 되돌리기에만 쓰고, 밖으로는 publicValue 로 */
export function rawValue(el: Element): string | null {
  const ed = editors.get(el)
  if (ed) return ed.get()
  if (el instanceof HTMLInputElement) {
    if (el.type === 'file') return null
    return el.type === 'checkbox' || el.type === 'radio' ? String(el.checked) : el.value
  }
  if (el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) return el.value
  return null
}

export function publicValue(el: Element, raw: string | null, max = MAX_VALUE): string | undefined {
  if (raw === null) return undefined
  if (isSecret(el)) return raw ? HIDDEN_VALUE : ''
  return raw.length > max ? `${raw.slice(0, max)}…(${raw.length} characters)` : raw
}

export function fieldError(el: HTMLElement): string | undefined {
  if (el.getAttribute('aria-invalid') !== 'true') return undefined
  return clean((el.closest('.field') ?? el.parentElement)?.querySelector('.field__error')?.textContent) || 'invalid'
}

export function describe(el: HTMLElement, full = false): TargetInfo {
  const kind = kindOf(el)
  const t: TargetInfo = { id: el.dataset.ui!, kind, label: labelOf(el) }
  const v = publicValue(el, rawValue(el), full ? 40_000 : MAX_VALUE)
  if (v !== undefined) t.value = v
  if (el instanceof HTMLSelectElement) t.options = [...el.options].slice(0, MAX_OPTIONS).map((o) => (o.value === clean(o.text) ? o.value : `${o.value} = ${clean(o.text)}`))
  if ((el as HTMLInputElement).disabled || (kind === 'editor' && editors.get(el)!.readOnly)) t.disabled = true
  if (closedDetails(el)) t.collapsed = true
  if (kind === 'button' && !isPressable(el)) t.person_only = true
  if (kind === 'button' && el.getAttribute('aria-pressed')) t.value = el.getAttribute('aria-pressed') === 'true' ? 'on' : 'off'
  const err = fieldError(el)
  if (err) t.error = err
  if (el instanceof HTMLAnchorElement) t.href = el.pathname + el.search
  if (kind === 'area' && full) t.value = clean(el.innerText).slice(0, 4000)
  const c = charts.get(el)
  if (c) {
    const xs = c.data()[0] ?? []
    t.chart = { series: c.series, from_secs: xs[0] ?? 0, to_secs: xs[xs.length - 1] ?? 0 }
  }
  return t
}

export const allTargets = () => [...document.querySelectorAll<HTMLElement>('[data-ui]')].filter(isShown)

export interface ScreenInfo {
  path: string
  heading: string
  elements: TargetInfo[]
  note?: string
}

const MAX_ELEMENTS = 150

/** 지금 화면에서 짚거나 바꿀 수 있는 것들. ids 를 주면 그것만 자세히 */
export function readScreen(ids?: string[]): ScreenInfo {
  const all = allTargets().filter((el) => !ids?.length || ids.includes(el.dataset.ui!))
  const s: ScreenInfo = {
    path: location.pathname + location.search,
    heading: clean(document.querySelector('main h1')?.textContent),
    elements: all.slice(0, MAX_ELEMENTS).map((el) => describe(el, !!ids?.length)),
  }
  if (all.length > MAX_ELEMENTS) s.note = `Showing the first ${MAX_ELEMENTS} of ${all.length} elements`
  return s
}
