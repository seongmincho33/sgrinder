import { tx } from '@/shared/i18n'
import { Alert, Button, Card } from '@/shared/ui'
import { useSetDiscoveryEnabled } from '../model/queries'

/** Turns discovery, which is off by default, on and off */
export function DiscoverySwitch({ enabled }: { enabled: boolean }) {
  const set = useSetDiscoveryEnabled()
  if (enabled) {
    return (
      <div className="discovery__switch">
        <span className="chip">{tx('nearbyDiscovery.scanningIsOn')}</span>
        <Button size="sm" variant="ghost" disabled={set.isPending} onClick={() => set.mutate(false)}>{tx('nearbyDiscovery.turnOff')}</Button>
      </div>
    )
  }
  return (
    <Card title={tx('nearbyDiscovery.nearbyServerScanIsOff')}>
      <ul className="settings-list">
        <li>{tx('nearbyDiscovery.noLoad')}</li>
        <li>{tx('nearbyDiscovery.whenOnAgentsSlowlyProbe')}</li>
        <li>{tx('nearbyDiscovery.noCloudApiIsUsed')}</li>
        <li>{tx('nearbyDiscovery.turningItOnDoesntStart')}</li>
      </ul>
      <Alert>{tx('nearbyDiscovery.securityToolsIdsCloudSecurity')}</Alert>
      <div className="discovery__actions">
        <Button variant="primary" disabled={set.isPending} onClick={() => set.mutate(true)}>{tx('nearbyDiscovery.turnOnNearbyServerScan')}</Button>
      </div>
      {set.error && <Alert tone="critical">{set.error.message}</Alert>}
    </Card>
  )
}
