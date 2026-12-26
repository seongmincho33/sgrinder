import type { Finding } from '@/entities/test-run'
import { tx } from '@/shared/i18n'
import { Button } from '@/shared/ui'
import { showFinding } from '../model/show'
import { findingText } from '../model/text'
import './run-insights.css'

const MAX = 5

/** 규칙으로 찾은 이상. 그래프에서 짚어 주거나, 원인을 AI 에게 물어볼 수 있음 */
export function FindingList({ testId, findings, onAsk }: { testId: string; findings: Finding[]; onAsk(f: Finding): void }) {
  // 많으면 최근 것부터 남김
  const shown = findings.slice(-MAX)
  return (
    <ul className="findings">
      {shown.map((f) => {
        const t = findingText(f)
        return (
          <li key={f.key} className="finding">
            <span className="finding__time">{t.time}</span>
            <div className="finding__body">
              <strong>{t.title}</strong>
              {t.details.map((d) => (
                <span key={d}>{d}</span>
              ))}
            </div>
            <span className="finding__actions">
              <Button size="sm" onClick={() => void showFinding(testId, f)}>{tx('insight.showOnChart')}</Button>
              <Button size="sm" variant="ghost" onClick={() => onAsk(f)}>{tx('insight.askAi')}</Button>
            </span>
          </li>
        )
      })}
      {findings.length > MAX && <li className="card__sub">{tx('insight.earlierHidden', { n: findings.length - MAX })}</li>}
    </ul>
  )
}
