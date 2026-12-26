import type { DiscoveredService } from '@/shared/api'
import { HintItem } from '@/entities/security'
import { tx } from '@/shared/i18n'

/** Security hints of one server: what was seen, why it matters, how to close it */
export function HintList({ svc, onAsk }: { svc: DiscoveredService; onAsk(text: string): void }) {
  if (!svc.hints.length) return null
  return (
    <div className="hints" data-ui="nearby-hints">
      <h3>{tx('nearbyMap.hintsTitle')}</h3>
      <ul>
        {svc.hints.map((h) => (
          <HintItem key={h.id} hint={h} url={svc.base_url || `${svc.host}:${svc.port}`} onAsk={onAsk} />
        ))}
      </ul>
      <p className="discovery__hint">{tx('nearbyMap.hintsNote')}</p>
    </div>
  )
}
