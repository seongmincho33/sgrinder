import type { LogEntry } from '@/shared/api'
import { useEffect, useRef } from 'react'
import { languageCode, serverText, tx } from '@/shared/i18n'

const time = new Intl.DateTimeFormat(languageCode(), { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })

/** Progress messages (nGrinder's test progress and agent logs). Follows new lines to the bottom. */
export function LogList({ logs, follow }: { logs: LogEntry[]; follow?: boolean }) {
  const ref = useRef<HTMLUListElement>(null)
  useEffect(() => {
    const el = ref.current
    if (follow && el) el.scrollTop = el.scrollHeight
  }, [logs.length, follow])
  if (!logs.length) return <p className="card__sub">{tx('testRun.noLogs')}</p>
  return (
    <ul className="log-list" ref={ref}>
      {logs.map((l, i) => (
        <li key={i} className={l.level}>
          <time>{time.format(new Date(l.at_unix_ms))}</time>
          <span className="src">{l.source}</span>
          <span>{serverText(l.message)}</span>
        </li>
      ))}
    </ul>
  )
}
