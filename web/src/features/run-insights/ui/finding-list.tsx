import type { Finding } from '@/entities/test-run'
import { tx } from '@/shared/i18n'
import { Button } from '@/shared/ui'
import { showFinding } from '../model/show'
import { findingText } from '../model/text'
import './run-insights.css'

const MAX = 5

/** Anomalies found by rules. Can point at them on the chart, or ask the AI about the cause */
export function FindingList({ testId, findings, onAsk }: { testId: string; findings: Finding[]; onAsk(f: Finding): void }) {
  // If there are many, keep the latest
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
