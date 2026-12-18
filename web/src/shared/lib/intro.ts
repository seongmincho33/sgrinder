/** 첫 진입 인트로를 이미 봤는지 (브라우저마다 한 번). 도움말 메뉴에서 다시 볼 수 있음. */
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
    /* 저장소를 못 쓰면 이번 세션에서만 안 보임 */
  }
}

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** 인트로를 다시 재생 (헤더 도움말 메뉴에서) */
export function replayIntro() {
  dispatchEvent(new Event(EVENT))
}

export function onIntroReplay(fn: () => void) {
  addEventListener(EVENT, fn)
  return () => removeEventListener(EVENT, fn)
}
