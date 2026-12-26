import { useSyncExternalStore } from 'react'

/** 다른 화면의 버튼에서 도우미에게 넘기는 질문. 사람이 버튼을 눌렀을 때만 부릅니다. */
export interface Ask {
  text: string
  /** 이 테스트를 보고 있는 것으로 알림 */
  testId: string
}

let ask: Ask | null = null
const subs = new Set<() => void>()
const set = (a: Ask | null) => {
  ask = a
  subs.forEach((f) => f())
}

export const askAssistant = (a: Ask) => set(a)

/** 질문을 꺼내 비움. 두 번 보내지 않도록 */
export function takeAsk(): Ask | null {
  const a = ask
  if (a) set(null)
  return a
}

export const usePendingAsk = () =>
  useSyncExternalStore((f) => {
    subs.add(f)
    return () => subs.delete(f)
  }, () => ask)
