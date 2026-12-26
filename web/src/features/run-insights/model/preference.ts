import { useSyncExternalStore } from 'react'

const KEY = 'sgrinder.alerts'
const subs = new Set<() => void>()

/** Whether to speak up about anomalies during a run. Stored only in this browser, on by default */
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
