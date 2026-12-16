import { useState } from 'react'
import type { ConfirmItem } from '@/shared/api'
import { Button, Checkbox } from '@/shared/ui'

/**
 * 실제 트래픽을 보내는 작업의 승인 카드. 내용은 AI 가 쓴 문장이 아니라 컨트롤러가
 * 실제 입력(스크립트, 설정)에서 뽑은 값입니다. 권한 확인을 체크해야 승인할 수 있습니다.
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
    <div className={['confirm-card', heavy && 'confirm-card--heavy'].filter(Boolean).join(' ')} role="group" aria-label={item.title}>
      <div className="confirm-card__head">
        <span className="confirm-card__badge">승인 필요</span>
        <strong>{item.title}</strong>
      </div>
      {item.details.length > 0 && (
        <dl className="confirm-card__details">
          {item.details.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="confirm-card__targets">
        <div className="confirm-card__label">요청을 보낼 대상 서버</div>
        {item.targets.length ? (
          <ul>
            {item.targets.map((t) => (
              <li key={t}>
                <code>{t}</code>
                {item.new_targets.includes(t) && <span className="chip confirm-card__new">새 대상</span>}
              </li>
            ))}
          </ul>
        ) : (
          <div className="confirm-card__muted">스크립트에서 찾지 못했습니다</div>
        )}
      </div>
      {item.warnings.map((w) => (
        <div key={w} className="confirm-card__warn">
          {w}
        </div>
      ))}
      {item.script && (
        <details className="confirm-card__script">
          <summary>스크립트 보기</summary>
          <pre>{item.script}</pre>
        </details>
      )}
      <Checkbox
        checked={authorized}
        onChange={setAuthorized}
        disabled={disabled}
        label="위 서버는 내가 소유했거나 부하 테스트 허가를 받은 서버입니다"
      />
      <div className="confirm-card__actions">
        <Button variant={heavy ? 'danger' : 'primary'} size="sm" disabled={disabled || !authorized} onClick={() => onDecide(true)}>
          {heavy ? '승인하고 시작' : '승인하고 실행'}
        </Button>
        <Button size="sm" disabled={disabled} onClick={() => onDecide(false)}>
          거부
        </Button>
      </div>
    </div>
  )
}
