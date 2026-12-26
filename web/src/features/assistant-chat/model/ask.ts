import { useSyncExternalStore } from 'react'

/** A question handed to the assistant from a button on another screen. Call it only when a person pressed the button. */
export interface Ask {
  text: string
  /** Tell it that this test is being viewed. Without it, the question is about the page that is open */
  testId?: string
}

let ask: Ask | null = null
const subs = new Set<() => void>()
const set = (a: Ask | null) => {
  ask = a
  subs.forEach((f) => f())
}

export const askAssistant = (a: Ask) => set(a)

/** Takes the question out and clears it, so that it is not sent twice */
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
