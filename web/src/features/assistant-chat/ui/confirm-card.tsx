import { useState } from 'react'
import type { ConfirmItem } from '@/shared/api'
import { serverText, tx } from '@/shared/i18n'
import { Button, Checkbox } from '@/shared/ui'

/**
 * Approval card for an action that sends real traffic. Its contents are not sentences written by the AI but values
 * the controller took from the real input (script, settings). The permission box must be checked to approve.
 */
export function ConfirmCard({
  item,
  disabled,
  onDecide,
}: {
  item: ConfirmItem
  disabled?: boolean
  onDecide(approved: boolean): void
}) {
  const [authorized, setAuthorized] = useState(false)
  const heavy = item.tool === 'create_test'
  return (
    <div className={['confirm-card', heavy && 'confirm-card--heavy'].filter(Boolean).join(' ')} role="group" aria-label={serverText(item.title)}>
      <div className="confirm-card__head">
        <span className="confirm-card__badge">{tx('assistantChat.approvalNeeded')}</span>
        <strong>{serverText(item.title)}</strong>
      </div>
      {item.details.length > 0 && (
        <dl className="confirm-card__details">
          {item.details.map(([k, v]) => (
            <div key={k}>
              <dt>{serverText(k)}</dt>
              <dd>{serverText(v)}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="confirm-card__targets">
        <div className="confirm-card__label">{tx('assistantChat.serversThatWillReceiveRequests')}</div>
        {item.targets.length ? (
          <ul>
            {item.targets.map((t) => (
              <li key={t}>
                <code>{t}</code>
                {item.new_targets.includes(t) && <span className="chip confirm-card__new">{tx('assistantChat.newTarget')}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <div className="confirm-card__muted">{tx('assistantChat.noneFoundInTheScript')}</div>
        )}
      </div>
      {item.warnings.map((w) => (
        <div key={w} className="confirm-card__warn">
          {serverText(w)}
        </div>
      ))}
      {item.script && (
        <details className="confirm-card__script">
          <summary>{tx('assistantChat.viewScript')}</summary>
          <pre>{item.script}</pre>
        </details>
      )}
      <Checkbox
        checked={authorized}
        onChange={setAuthorized}
        disabled={disabled}
        label={tx('assistantChat.iOwnTheseServersOr')}
      />
      <div className="confirm-card__actions">
        <Button variant={heavy ? 'danger' : 'primary'} size="sm" disabled={disabled || !authorized} onClick={() => onDecide(true)}>
          {heavy ? tx('assistantChat.approveAndStart') : tx('assistantChat.approveAndRun')}
        </Button>
        <Button size="sm" disabled={disabled} onClick={() => onDecide(false)}>{tx('assistantChat.decline')}</Button>
      </div>
    </div>
  )
}
