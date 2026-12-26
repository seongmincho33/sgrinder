import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { tr, tx } from '@/shared/i18n'
import { CLOSE_MS, DepthCtx, LOCK_MS, MAX_DEPTH, OPEN_MS, TermCtx, type Entry } from './term-context'
import { CATEGORY_LABEL, parseBody, TERMS, type TermId } from '@/shared/glossary'
import './term.css'

const STORAGE = 'sgrinder.hints'

/**
 * Nested term tooltips. Hovering a term shows its explanation, and staying there for a moment pins it.
 * Moving into a pinned tooltip and hovering a term inside it opens the next one (drill-down).
 * Tooltips the mouse has left close from the lower ones on. A click pins at once, and Esc closes the top one.
 */
export function TermProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabledState] = useState(() => localStorage.getItem(STORAGE) !== 'off')
  const [stack, setStack] = useState<Entry[]>([])
  const stackRef = useRef(stack)
  useLayoutEffect(() => {
    stackRef.current = stack
  }, [stack])
  const seq = useRef(0)
  const tips = useRef(new Map<number, HTMLElement>())
  const point = useRef<{ x: number; y: number } | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const lockTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>())

  const setEnabled = useCallback((v: boolean) => {
    localStorage.setItem(STORAGE, v ? 'on' : 'off')
    setEnabledState(v)
    if (!v) setStack([])
  }, [])

  /** Finds how many tooltips to keep for the mouse position */
  const keepCount = useCallback(() => {
    const p = point.current
    const s = stackRef.current
    if (!p) return s.length
    const el = document.elementFromPoint(p.x, p.y)
    for (let i = s.length - 1; i >= 0; i--) {
      const e = s[i]
      const inAnchor = !!el && e.anchor.contains(el)
      const tip = tips.current.get(e.key)
      const inTip = !!el && !!tip && tip.contains(el)
      if (inAnchor || (e.locked && inTip)) return i + 1
    }
    return 0
  }, [])

  const evaluate = useCallback(() => {
    if (!stackRef.current.length) return
    if (keepCount() >= stackRef.current.length) {
      clearTimeout(closeTimer.current)
      closeTimer.current = undefined
    } else if (!closeTimer.current) {
      closeTimer.current = setTimeout(() => {
        closeTimer.current = undefined
        const n = keepCount()
        setStack((s) => (n < s.length ? s.slice(0, n) : s))
      }, CLOSE_MS)
    }
  }, [keepCount])

  const open = useCallback(
    (id: TermId, anchor: HTMLElement, owner: string, depth: number, lock = false) => {
      if (depth >= MAX_DEPTH) return
      const cur = stackRef.current[depth]
      if (cur && cur.anchor === anchor) {
        if (lock && !cur.locked) setStack((s) => s.map((e) => (e.key === cur.key ? { ...e, locked: true } : e)))
        return
      }
      const key = ++seq.current
      setStack((s) => [...s.slice(0, depth), { key, id, anchor, owner, locked: lock }])
      if (!lock) {
        lockTimers.current.set(
          key,
          setTimeout(() => {
            lockTimers.current.delete(key)
            // Pin it if the mouse was over the term until then
            const s = stackRef.current
            const i = s.findIndex((e) => e.key === key)
            if (i >= 0 && keepCount() > i) setStack((st) => st.map((e) => (e.key === key ? { ...e, locked: true } : e)))
          }, LOCK_MS),
        )
      }
    },
    [keepCount],
  )

  const closeFrom = useCallback((depth: number) => setStack((s) => s.slice(0, depth)), [])

  // Always remember the mouse position (movement before a tooltip opens matters for pinning too)
  useEffect(() => {
    const track = (e: PointerEvent) => {
      point.current = { x: e.clientX, y: e.clientY }
    }
    addEventListener('pointermove', track, { passive: true, capture: true })
    return () => removeEventListener('pointermove', track, { capture: true })
  }, [])

  // Watch for closing, keys and scrolling only while a tooltip is open
  const active = stack.length > 0
  useEffect(() => {
    if (!active) return
    let raf = 0
    const move = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(evaluate)
    }
    const down = (e: PointerEvent) => {
      const t = e.target as Node
      const s = stackRef.current
      const inside = s.some((x) => x.anchor.contains(t) || tips.current.get(x.key)?.contains(t))
      if (!inside) setStack([])
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStack((s) => s.slice(0, -1))
    }
    const scroll = () => setStack([])
    addEventListener('pointermove', move, { passive: true })
    addEventListener('pointerdown', down)
    addEventListener('keydown', key)
    addEventListener('scroll', scroll, { passive: true })
    return () => {
      cancelAnimationFrame(raf)
      removeEventListener('pointermove', move)
      removeEventListener('pointerdown', down)
      removeEventListener('keydown', key)
      removeEventListener('scroll', scroll)
    }
  }, [active, evaluate])

  // Clean up timers of closed tooltips
  useEffect(() => {
    for (const [k, t] of lockTimers.current)
      if (!stack.some((e) => e.key === k)) {
        clearTimeout(t)
        lockTimers.current.delete(k)
      }
  }, [stack])

  const value = useMemo(() => ({ enabled, setEnabled, stack, open, closeFrom }), [enabled, setEnabled, stack, open, closeFrom])

  return (
    <TermCtx.Provider value={value}>
      {children}
      {createPortal(
        stack.map((e, i) => (
          <DepthCtx.Provider key={e.key} value={i + 1}>
            <Tooltip
              entry={e}
              depth={i}
              register={(el) => (el ? tips.current.set(e.key, el) : tips.current.delete(e.key))}
              onClose={() => closeFrom(i)}
            />
          </DepthCtx.Provider>
        )),
        document.body,
      )}
    </TermCtx.Provider>
  )
}

/**
 * A term. Hovering it shows a tooltip with its explanation.
 * Use it as <Term id="tps">TPS</Term>. Without children, it shows the title from the glossary.
 */
export function Term({ id, children }: { id: TermId; children?: ReactNode }) {
  const c = useContext(TermCtx)
  const depth = useContext(DepthCtx)
  const ref = useRef<HTMLSpanElement>(null)
  const uid = useId()
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const label = children ?? TERMS[id].title
  if (!c?.enabled) return <>{label}</>
  const isOpen = c.stack[depth]?.owner === uid
  return (
    <span
      ref={ref}
      className={depth > 0 ? 'term term--nested' : 'term'}
      tabIndex={0}
      role="button"
      aria-expanded={isOpen}
      aria-label={tx('ui.explainTerm', { term: typeof label === 'string' ? label : TERMS[id].title })}
      onPointerEnter={(e) => {
        if (e.pointerType === 'touch') return
        clearTimeout(timer.current)
        timer.current = setTimeout(() => ref.current && c.open(id, ref.current, uid, depth), OPEN_MS)
      }}
      onPointerLeave={() => clearTimeout(timer.current)}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (!ref.current) return
        if (isOpen && c.stack[depth].locked) c.closeFrom(depth)
        else c.open(id, ref.current, uid, depth, true)
      }}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && ref.current) {
          e.preventDefault()
          c.open(id, ref.current, uid, depth, true)
        }
      }}
    >
      {label}
    </span>
  )
}

function Tooltip({
  entry,
  depth,
  register,
  onClose,
}: {
  entry: Entry
  depth: number
  register(el: HTMLElement | null): void
  onClose(): void
}) {
  const el = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const t = TERMS[entry.id]

  useLayoutEffect(() => {
    const tip = el.current
    if (!tip) return
    register(tip)
    const a = entry.anchor.getBoundingClientRect()
    const w = tip.offsetWidth
    const h = tip.offsetHeight
    const gap = 6
    let left = Math.min(Math.max(8, a.left), innerWidth - w - 8)
    let top = a.bottom + gap
    if (top + h > innerHeight - 8) top = a.top - h - gap
    if (top < 8) {
      // If there is no room above or below, go to the side
      top = Math.max(8, Math.min(a.top, innerHeight - h - 8))
      left = a.right + gap + w < innerWidth ? a.right + gap : Math.max(8, a.left - w - gap)
    }
    setPos({ left, top })
    return () => register(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.anchor, entry.id])

  return (
    <div
      ref={el}
      className={`term-tip${entry.locked ? ' term-tip--locked' : ''}`}
      role={entry.locked ? 'dialog' : 'tooltip'}
      aria-label={t.title}
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, zIndex: 1000 + depth }}
    >
      <header className="term-tip__head">
        <strong>{t.title}</strong>
        <span className="term-tip__cat">{tx(CATEGORY_LABEL[t.category])}</span>
        {entry.locked && (
          <button type="button" className="term-tip__close" aria-label={tx('common.close')} onClick={onClose}>
            ✕
          </button>
        )}
      </header>
      <div className="term-tip__body">
        <TermBody id={entry.id} />
      </div>
      {'see' in t && t.see && (
        <div className="term-tip__see">{tr('ui.seeAlso', { list: t.see.map((s) => (
            <Term key={s} id={s as TermId} />
          )) })}</div>
      )}
      <footer className="term-tip__foot">
        {entry.locked ? (
          <span>{tx('ui.pinnedHoverOverAnUnderlined')}</span>
        ) : (
          <>
            <span>{tx('ui.holdStillToPinOr')}</span>
            <span className="term-tip__lock" style={{ animationDuration: `${LOCK_MS}ms` }} aria-hidden />
          </>
        )}
      </footer>
    </div>
  )
}

/** Body of a term. [[term]] inside it becomes a Term that opens its own tooltip. */
export function TermBody({ id }: { id: TermId }) {
  return (
    <>
      {TERMS[id].body.split(/\n\s*\n/).map((p, i) => (
        <p key={i}>
          {parseBody(p).map((part, j) =>
            'term' in part ? (
              <Term key={j} id={part.term}>
                {part.label}
              </Term>
            ) : (
              <span key={j}>{part.text}</span>
            ),
          )}
        </p>
      ))}
    </>
  )
}
