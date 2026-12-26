import { useSyncExternalStore } from 'react'
import type { Finding } from '@/entities/test-run'

/** 도우미가 먼저 건네는 말 */
export type Notice = { key: string; testId: string; testName: string } & (
  | { kind: 'finding'; finding: Finding }
  | { kind: 'finished'; goalsMet: boolean | null; findings: number }
  | { kind: 'failed' }
)

/** 한 실행에서 이보다 많이 알리지 않음. 나머지는 테스트 화면에 있음 */
const PER_TEST = 3
const STORAGE = 'sgrinder.alerts.closed'

let notices: Notice[] = []
const closed = new Set<string>(loadClosed())
const subs = new Set<() => void>()

function loadClosed(): string[] {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(STORAGE) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

const set = (next: Notice[]) => {
  notices = next
  subs.forEach((f) => f())
}

export const useNotices = () =>
  useSyncExternalStore((f) => {
    subs.add(f)
    return () => subs.delete(f)
  }, () => notices)

/** 이미 떠 있으면 수치만 바꾸고, 닫은 것은 다시 띄우지 않음 */
export function putNotice(n: Notice) {
  if (closed.has(n.key)) return
  const i = notices.findIndex((x) => x.key === n.key)
  if (i >= 0) return set(notices.with(i, n))
  const told = notices.filter((x) => x.testId === n.testId).length + [...closed].filter((k) => k.startsWith(`${n.testId}|`)).length
  if (n.kind === 'finding' && told >= PER_TEST) return
  set([...notices, n])
}

export function dismissNotice(key: string) {
  closed.add(key)
  try {
    sessionStorage.setItem(STORAGE, JSON.stringify([...closed].slice(-200)))
  } catch {
    /* 저장하지 못해도 이 화면에서는 닫힘 */
  }
  set(notices.filter((n) => n.key !== key))
}

export const clearFindings = (testId: string) => set(notices.filter((n) => n.testId !== testId || n.kind !== 'finding'))
