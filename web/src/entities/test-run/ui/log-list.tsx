import type { LogEntry } from '@/shared/api'
import { useEffect, useRef } from 'react'
import { languageCode, serverText, tx } from '@/shared/i18n'

const time = new Intl.DateTimeFormat(languageCode(), { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })

/** 진행 메시지 (nGrinder 의 테스트 진행 로그·에이전트 로그). 새 줄이 오면 아래로 따라감. */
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
