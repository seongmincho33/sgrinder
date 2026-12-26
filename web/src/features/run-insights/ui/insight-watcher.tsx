import { useEffect, useMemo, useState } from 'react'
import { isActive } from '@/shared/api'
import { computeVerdict, findInsights, useLiveTest, useTestList } from '@/entities/test-run'
import { clearFindings, putNotice } from '../model/notices'
import { useAlertsOn } from '../model/preference'

/** How many tests to watch at once (one live connection each) */
const MAX_WATCHED = 3

/** Watches running tests from any screen, and speaks up when an anomaly shows or a run ends. It does not call the AI. */
export function InsightWatcher({ viewing }: { viewing?: string }) {
  const on = useAlertsOn()
  return on ? <Watchers viewing={viewing} /> : null
}

function Watchers({ viewing }: { viewing?: string }) {
  const running = useTestList({ filter: 'running', page: 0, size: 20 })
  // A finished test leaves the list first, so remember it separately until the news that it ended arrives
  const [watched, setWatched] = useState<string[]>([])
  const [done, setDone] = useState<string[]>([])
  const fresh = (running.data?.items ?? []).filter((t) => isActive(t.status) && !watched.includes(t.id) && !done.includes(t.id)).map((t) => t.id)
  const room = MAX_WATCHED - watched.length
  if (fresh.length && room > 0) setWatched([...watched, ...fresh.slice(0, room)])
  return watched.map((id) => (
    <Watch
      key={id}
      id={id}
      viewing={viewing === id}
      onDone={() => {
        setWatched((w) => w.filter((x) => x !== id))
        setDone((d) => [...d, id])
      }}
    />
  ))
}

function Watch({ id, viewing, onDone }: { id: string; viewing: boolean; onDone(): void }) {
  const live = useLiveTest(id)
  const { test, status, report, version, ticks, monitors, errorSamples } = live
  const findings = useMemo(
    () =>
      test && status === 'running' && version > 0
        ? findInsights({ ticks, config: test.config, monitors, errorSamples, startedAt: test.started_at_unix_ms })
        : [],
    // ticks grows in place, so changes are detected through version
    [test, status, version, ticks, monitors, errorSamples],
  )

  useEffect(() => {
    if (!test) return
    for (const finding of findings) putNotice({ kind: 'finding', key: `${id}|${finding.key}`, testId: id, testName: test.name, finding })
  }, [findings, id, test])

  useEffect(() => {
    if (!test) {
      if (live.connection === 'closed') onDone()
      return
    }
    const name = { testId: id, testName: test.name }
    if (report) {
      clearFindings(id)
      // The screen being viewed turns into the report on the spot
      if (!viewing) {
        const found = findInsights({
          ticks: report.timeline,
          config: test.config,
          monitors: report.monitors,
          errorSamples: report.error_samples,
          startedAt: report.started_at_unix_ms,
          interrupted: report.end_reason !== 'duration' && report.end_reason !== 'iterations',
        })
        const t = report.total
        const checks = Object.values(report.checks)
        const v = computeVerdict(
          {
            requests: t.count,
            errors: t.errors,
            p95_ms: t.p95_ms,
            rps: report.rps,
            checkPasses: checks.reduce((a, c) => a + c.passes, 0),
            checkFails: checks.reduce((a, c) => a + c.fails, 0),
          },
          test.config.slo,
        )
        putNotice({ kind: 'finished', key: `${id}|finished`, ...name, goalsMet: v.level === 'none' ? null : v.level !== 'fail', findings: found.length })
      }
      onDone()
    } else if (status === 'failed') {
      clearFindings(id)
      if (!viewing) putNotice({ kind: 'failed', key: `${id}|failed`, ...name })
      onDone()
    } else if (status === 'canceled') onDone()
    // Tell it only once: based on the screen that was open at the moment it ended
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [report, status, test, live.connection])

  return null
}
