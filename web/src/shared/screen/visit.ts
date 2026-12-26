/** 지금 화면을 연 번호와, 그 화면에서 저장하지 않은 입력이 있는지. */

let visit = 0
let edited: Element | null = null
let navigate: ((path: string) => void) | null = null

export const currentVisit = () => visit
export const goTo = (path: string) => {
  if (!navigate) throw new Error('The screen is not ready')
  navigate(path)
}

/** app/root/router.tsx 의 경로와 같아야 합니다 (screen.test.ts 가 확인). */
export const PAGE_PATHS = ['/', '/tests', '/tests/new', '/tests/:id', '/tests/:id/edit', '/compare', '/scripts', '/scripts/edit', '/agents', '/agents/discover', '/agents/:id', '/glossary', '/settings']
const PAGE_RE = new RegExp(`^(?:${PAGE_PATHS.map((p) => p.replace(/:id/g, '[\\w.%-]+')).join('|')})$`)

export const isKnownPath = (path: string) => PAGE_RE.test(path.split(/[?#]/)[0])

/** data-ui-form 안의 입력만 셉니다. 검색 칸 같은 것은 잃어도 되니까 */
export function markEdited(el: Element) {
  edited = el.closest('[data-ui-form]') ?? edited
}
export const hasUnsavedEdits = () => !!edited?.isConnected

export function onVisit() {
  visit++
  edited = null
}

export function connect(nav: (path: string) => void): () => void {
  navigate = nav
  const on = (e: Event) => e.target instanceof Element && markEdited(e.target)
  document.addEventListener('input', on, true)
  document.addEventListener('change', on, true)
  return () => {
    navigate = null
    document.removeEventListener('input', on, true)
    document.removeEventListener('change', on, true)
  }
}
