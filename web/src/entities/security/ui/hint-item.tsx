import type { SecurityHint } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { Button } from '@/shared/ui'
import { HINT_TEXT } from '../model/hint-text'

/** One thing worth checking: what was seen, why it matters, what to do */
export function HintItem({ hint, url, onAsk }: { hint: SecurityHint; url: string; onAsk(text: string): void }) {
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
