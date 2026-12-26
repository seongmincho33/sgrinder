import { useSyncExternalStore } from 'react'
import type { Finding } from '@/entities/test-run'

/** What the assistant says first */
export type Notice = { key: string; testId: string; testName: string } & (
  | { kind: 'finding'; finding: Finding }
  | { kind: 'finished'; goalsMet: boolean | null; findings: number }
  | { kind: 'failed' }
)

/** At most this many notices for one run. The rest are on the test screen */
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

/** If it is already showing, only update the figures. Do not show a closed one again */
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
    /* closed on this screen even if it cannot be saved */
  }
  set(notices.filter((n) => n.key !== key))
}

export const clearFindings = (testId: string) => set(notices.filter((n) => n.testId !== testId || n.kind !== 'finding'))
