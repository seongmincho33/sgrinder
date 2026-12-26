import type { DiscoveredService, SecurityHint } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { Button } from '@/shared/ui'
import { HINT_TEXT } from '../model/hint-text'

/** Security hints of one server: what was seen, why it matters, how to close it */
export function HintList({ svc, onAsk }: { svc: DiscoveredService; onAsk(text: string): void }) {
  if (!svc.hints.length) return null
  return (
    <div className="hints" data-ui="nearby-hints">
      <h3>{tx('nearbyMap.hintsTitle')}</h3>
      <ul>
        {svc.hints.map((h) => (
          <Hint key={h.id} hint={h} url={svc.base_url || `${svc.host}:${svc.port}`} onAsk={onAsk} />
        ))}
      </ul>
      <p className="discovery__hint">{tx('nearbyMap.hintsNote')}</p>
    </div>
  )
}

function Hint({ hint, url, onAsk }: { hint: SecurityHint; url: string; onAsk(text: string): void }) {
  const t = HINT_TEXT[hint.id]
  const title = tx(t.title)
  return (
    <li className={`hints__item hints__item--${hint.level}`}>
      <div className="hints__head">
        <span className="chip chip--tag">{tx(hint.level === 'check' ? 'nearbyMap.worthChecking' : 'nearbyMap.goodToKnow')}</span>
        <strong>{title}</strong>
        {hint.detail && <code>{hint.detail}</code>}
      </div>
      <p>{tx(t.why)}</p>
      <p><strong>{tx('nearbyMap.howToClose')}</strong> {tx(t.fix)}</p>
      <Button size="sm" variant="ghost" onClick={() => onAsk(tx('nearbyMap.askHint', { url, title }))}>{tx('insight.askAi')}</Button>
    </li>
  )
}
