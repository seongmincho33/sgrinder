/** Number of the current screen visit, and whether it has input that is not saved. */

let visit = 0
let edited: Element | null = null
let navigate: ((path: string) => void) | null = null

export const currentVisit = () => visit
export const goTo = (path: string) => {
  if (!navigate) throw new Error('The screen is not ready')
  navigate(path)
}

/** Must match the paths in app/root/router.tsx (checked by screen.test.ts). */
export const PAGE_PATHS = ['/', '/tests', '/tests/new', '/tests/:id', '/tests/:id/edit', '/compare', '/connection', '/connection/:id', '/security', '/security/:id', '/scripts', '/scripts/edit', '/agents', '/agents/discover', '/agents/:id', '/glossary', '/settings']
const PAGE_RE = new RegExp(`^(?:${PAGE_PATHS.map((p) => p.replace(/:id/g, '[\\w.%-]+')).join('|')})$`)

export const isKnownPath = (path: string) => PAGE_RE.test(path.split(/[?#]/)[0])

/** Counts only input inside data-ui-form. Losing the text of a search box, for example, does not matter */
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
