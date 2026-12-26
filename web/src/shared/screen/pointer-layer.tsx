import { useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { tx } from '@/shared/i18n'
import { refreshUndo } from './actions'
import { hit, placeNotes, type Box } from './place'
import { clearPointers, removePointer, usePointers, type Pointer } from './pointers'
import { chartOf, findTarget } from './targets'
import { connect, onVisit } from './visit'
import './pointer-layer.css'

/** Outline and bubble of the element being pointed at. Repositioned every frame to follow scrolling, resizing and live updates. */
export function PointerLayer() {
  const pointers = usePointers()
  const { pathname, search } = useLocation()
  const nav = useNavigate()
  const layer = useRef<HTMLDivElement>(null)

  useEffect(() => connect((p) => void nav(p)), [nav])
  // No later than the effects of children: it must not clear what was pointed at on the new screen
  useLayoutEffect(() => {
    onVisit()
    clearPointers()
    refreshUndo()
  }, [pathname, search])

  useEffect(() => {
    if (!pointers.length) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.term-tip')) return
      e.stopPropagation() // so that the assistant panel does not close as well
      clearPointers()
    }
    document.addEventListener('keydown', onKey, true)
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      if (layer.current) layout(layer.current, pointers)
    }
    draw()
    return () => {
      cancelAnimationFrame(raf)
      document.body.classList.remove('pointers-left')
      document.removeEventListener('keydown', onKey, true)
    }
  }, [pointers])

  return (
    <div ref={layer} className="pointers" role="status" aria-live="polite">
      {pointers.map((p, i) => (
        <div key={p.key}>
          <div className={`pointers__ring${p.range ? ' pointers__ring--range' : ''}`} aria-hidden />
          {(p.note || p.measured) && (
            <div className="pointers__note">
              {pointers.length > 1 && <span className="pointers__n">{i + 1}</span>}
              <div className="pointers__text">
                {p.note}
                {p.measured && p.measured.length > 0 && (
                  <div className="pointers__measured">
                    <span>{tx('screen.measured')}</span> {p.measured.join(' · ')}
                  </div>
                )}
              </div>
              <button type="button" className="pointers__close" aria-label={tx('common.close')} onClick={() => removePointer(p.key)}>
                ✕
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

function boxOf(p: Pointer): Box | null {
  const el = findTarget(p.target)
  if (!el) return null
  if (p.range) return chartOf(el)?.rect(p.range.from, p.range.to) ?? null
  const r = el.getBoundingClientRect()
  return { left: r.left - 4, top: r.top - 4, width: r.width + 8, height: r.height + 8 }
}

function layout(root: HTMLElement, pointers: Pointer[]) {
  const rows = [...root.children] as HTMLElement[]
  const boxes = pointers.map(boxOf)
  const notes = rows.map((r) => r.children[1] as HTMLElement | undefined)
  const header = document.querySelector('.app-header')?.getBoundingClientRect().bottom ?? 0
  // If the panel covers what is pointed at and the left side is free, move to the left
  const panel = document.querySelector('.assistant-panel')?.getBoundingClientRect()
  const over = (left: number) => !!panel && boxes.some((b) => b && hit(b, { left, top: panel.top, width: panel.width, height: panel.height }))
  const view = document.documentElement.clientWidth
  if (panel && !document.body.classList.contains('pointers-left') && over(view - panel.width - 16) && !over(16)) document.body.classList.add('pointers-left')
  const spots = placeNotes(boxes, notes.map((n) => ({ width: n?.offsetWidth ?? 0, height: n?.offsetHeight ?? 0 })), { width: view, height: innerHeight, top: header }, panel ? [panel] : [])
  rows.forEach((row, i) => {
    const b = boxes[i]
    const s = spots[i]
    row.style.visibility = b && s ? '' : 'hidden'
    if (!b || !s) return
    const ring = row.children[0] as HTMLElement
    ring.style.transform = `translate(${b.left}px, ${b.top}px)`
    ring.style.width = `${b.width}px`
    ring.style.height = `${b.height}px`
    const note = notes[i]
    if (note) note.style.transform = `translate(${s.left}px, ${s.top}px)`
  })
}
