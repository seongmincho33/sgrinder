import { createContext, useContext } from 'react'
import type { TermId } from '@/shared/glossary'

/** 마우스를 올리고 이만큼 있으면 툴팁이 열림 */
export const OPEN_MS = 250
/** 툴팁이 열린 뒤 이만큼 계속 올려 두면 고정 (빅토리아 3 처럼) */
export const LOCK_MS = 900
/** 툴팁을 벗어난 뒤 닫히기까지 여유 */
export const CLOSE_MS = 300
export const MAX_DEPTH = 10

export interface Entry {
  key: number
  id: TermId
  anchor: HTMLElement
  /** 이 툴팁을 연 Term 의 useId */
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
/** 이 Term 이 몇 번째 툴팁 안에 있는지 (0 = 페이지) */
export const DepthCtx = createContext(0)

export function useTermSettings() {
  const c = useContext(TermCtx)
  return { enabled: c?.enabled ?? false, setEnabled: c?.setEnabled ?? (() => {}) }
}

