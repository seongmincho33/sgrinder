/** Whether the intro for first-time visitors was already seen (once per browser). It can be replayed from the help menu. */
const KEY = 'sgrinder.intro.seen'
const EVENT = 'sgrinder:intro'

export function introSeen(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return true
  }
}

export function markIntroSeen() {
  try {
    localStorage.setItem(KEY, '1')
  } catch {
    /* if storage is unavailable, it stays hidden only for this session */
  }
}

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Plays the intro again (from the help menu in the header) */
export function replayIntro() {
  dispatchEvent(new Event(EVENT))
}

export function onIntroReplay(fn: () => void) {
  addEventListener(EVENT, fn)
  return () => removeEventListener(EVENT, fn)
}
