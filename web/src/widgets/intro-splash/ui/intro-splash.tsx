import { useCallback, useEffect, useRef, useState } from 'react'
import { languageCode, tr, tx } from '@/shared/i18n'
import { introSeen, markIntroSeen, onIntroReplay, prefersReducedMotion } from '@/shared/lib'
import './intro-splash.css'

/** TPS curve: ramp-up → steady → slight wobble (within 480×160) */
const CURVE =
  'M0 150 C40 150 60 148 90 128 S150 60 190 46 S240 38 270 40 S310 34 340 38 S390 42 420 36 S460 40 480 38'
const AREA = `${CURVE} L480 160 L0 160 Z`
const PEAK = 12480
/** The curve finishes drawing when the number finishes counting up */
const DRAW_MS = 1300
const HOLD_MS = 2500
const EXIT_MS = 650

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)

/**
 * Intro of about 3 seconds, shown once on the first visit.
 * A load chart fills up, and the logo flies to its place in the header.
 * Clicking anywhere or pressing Esc skips it, and it is not shown when reduced motion is set.
 */
export function IntroSplash() {
  const [show, setShow] = useState(() => !introSeen() && !prefersReducedMotion())
  const [leaving, setLeaving] = useState(false)
  const [tps, setTps] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const mark = useRef<SVGSVGElement>(null)
  const skipBtn = useRef<HTMLButtonElement>(null)
  /** Leave only once, even if the automatic end and a skip coincide */
  const leavingRef = useRef(false)

  useEffect(
    () =>
      onIntroReplay(() => {
        if (prefersReducedMotion()) return
        setTps(0)
        leavingRef.current = false
        setLeaving(false)
        setShow(true)
      }),
    [],
  )

  const finish = useCallback(() => {
    markIntroSeen()
    setShow(false)
    setLeaving(false)
  }, [])

  const leave = useCallback(() => {
    if (leavingRef.current) return
    leavingRef.current = true
    setLeaving(true)
    markIntroSeen()
    // Move the logo to its place in the header (FLIP)
    const target = document.querySelector('.app-header__brand svg')
    const from = mark.current
    if (target && from && typeof from.animate === 'function') {
      const a = from.getBoundingClientRect()
      const b = target.getBoundingClientRect()
      const dx = b.left + b.width / 2 - (a.left + a.width / 2)
      const dy = b.top + b.height / 2 - (a.top + a.height / 2)
      const s = b.width / a.width
      from.animate([{ transform: 'none' }, { transform: `translate(${dx}px, ${dy}px) scale(${s})` }], {
        duration: EXIT_MS,
        easing: 'cubic-bezier(.6,0,.2,1)',
        fill: 'forwards',
      })
    }
    setTimeout(finish, EXIT_MS)
  }, [finish])

  // Count the number up, and end automatically
  useEffect(() => {
    if (!show) return
    skipBtn.current?.focus({ preventScroll: true })
    let raf = 0
    const t0 = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / DRAW_MS)
      setTps(Math.round(PEAK * easeOut(p)))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    const done = setTimeout(leave, HOLD_MS)
    return () => (cancelAnimationFrame(raf), clearTimeout(done))
  }, [show, leave])

  useEffect(() => {
    if (!show) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        leave()
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [show, leave])

  if (!show) return null
  return (
    <div
      ref={root}
      className={`intro${leaving ? ' intro--leaving' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={tx('introSplash.sgrinderIntro')}
      onClick={leave}
    >
      <div className="intro__stage">
        <div className="intro__graph" aria-hidden>
          <div className="intro__readout">
            <span className="intro__readout-label">TPS</span>
            <span className="intro__readout-value">{tps.toLocaleString(languageCode())}</span>
          </div>
          <svg viewBox="0 0 480 160">
            <defs>
              <linearGradient id="intro-fill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="var(--accent)" stopOpacity="0.22" />
                <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <g className="intro__grid">
              <line x1="0" x2="480" y1="40" y2="40" />
              <line x1="0" x2="480" y1="80" y2="80" />
              <line x1="0" x2="480" y1="120" y2="120" />
              <line x1="0" x2="480" y1="159.5" y2="159.5" />
            </g>
            <path className="intro__area" d={AREA} fill="url(#intro-fill)" />
            <path className="intro__curve" d={CURVE} pathLength={1} />
          </svg>
          <div className="intro__vusers">
            {Array.from({ length: 16 }, (_, i) => (
              <i key={i} style={{ animationDelay: `${120 + i * 45}ms` }} />
            ))}
          </div>
        </div>

        <div className="intro__brand">
          <svg ref={mark} className="intro__mark" width="40" height="40" viewBox="0 0 24 24" aria-hidden>
            <path d="M3 17l5-6 4 4 8-10" pathLength={1} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="intro__fade">
            <span className="intro__word">sgrinder</span>
          </span>
        </div>
        <p className="intro__fade">
          <span className="intro__tagline">{tx('introSplash.fewerErrorsMoreSpeedDistributed')}</span>
        </p>
      </div>

      <button
        ref={skipBtn}
        type="button"
        className="intro__skip"
        onClick={(e) => (e.stopPropagation(), leave())}
      >{tr('introSplash.skipKbd', { kbd: <kbd>Esc</kbd> })}</button>
    </div>
  )
}
