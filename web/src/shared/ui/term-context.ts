import { createContext, useContext } from 'react'
import type { TermId } from '@/shared/glossary'

/** A tooltip opens after hovering this long */
export const OPEN_MS = 250
/** A tooltip is pinned after hovering this much longer (as in Victoria 3) */
export const LOCK_MS = 900
/** Grace period before a tooltip closes after the mouse leaves it */
export const CLOSE_MS = 300
export const MAX_DEPTH = 10

export interface Entry {
  key: number
  id: TermId
  anchor: HTMLElement
  /** useId of the Term that opened this tooltip */
  owner: string
  locked: boolean
}

export interface Ctx {
  enabled: boolean
  setEnabled(v: boolean): void
  stack: Entry[]
  open(id: TermId, anchor: HTMLElement, owner: string, depth: number, lock?: boolean): void
  closeFrom(depth: number): void
}

export const TermCtx = createContext<Ctx | null>(null)
/** How many tooltips deep this Term is (0 = page) */
export const DepthCtx = createContext(0)

export function useTermSettings() {
  const c = useContext(TermCtx)
  return { enabled: c?.enabled ?? false, setEnabled: c?.setEnabled ?? (() => {}) }
}

