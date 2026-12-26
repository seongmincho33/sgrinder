import { useSyncExternalStore } from 'react'

const KEY = 'sgrinder.alerts'
const subs = new Set<() => void>()

/** 실행 중 이상을 먼저 알릴지. 이 브라우저에만 저장, 기본은 켬 */
const alertsOn = () => localStorage.getItem(KEY) !== 'off'

export function setAlertsOn(on: boolean) {
  localStorage.setItem(KEY, on ? 'on' : 'off')
  subs.forEach((f) => f())
}

export const useAlertsOn = () =>
  useSyncExternalStore((f) => {
    subs.add(f)
    return () => subs.delete(f)
  }, alertsOn)
