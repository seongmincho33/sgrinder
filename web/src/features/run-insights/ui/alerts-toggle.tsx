import { tx } from '@/shared/i18n'
import { setAlertsOn, useAlertsOn } from '../model/preference'

export function AlertsToggle() {
  const on = useAlertsOn()
  return (
    <label className="toolbar">
      <input type="checkbox" data-ui="settings-alerts" checked={on} onChange={(e) => setAlertsOn(e.target.checked)} />
      {tx('insight.alertsLabel')}
    </label>
  )
}
