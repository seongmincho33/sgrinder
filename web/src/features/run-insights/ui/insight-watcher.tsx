import { useEffect, useMemo, useState } from 'react'
import { isActive } from '@/shared/api'
import { computeVerdict, findInsights, useLiveTest, useTestList } from '@/entities/test-run'
import { clearFindings, putNotice } from '../model/notices'
import { useAlertsOn } from '../model/preference'

/** 한꺼번에 지켜볼 테스트 수 (실시간 연결 하나씩) */
const MAX_WATCHED = 3

/** 어느 화면에 있든 실행 중인 테스트를 지켜보고, 이상이 보이거나 끝나면 먼저 알립니다. AI 는 부르지 않습니다. */
export function InsightWatcher({ viewing }: { viewing?: string }) {
  const on = useAlertsOn()
  return on ? <Watchers viewing={viewing} /> : null
}

function Watchers({ viewing }: { viewing?: string }) {
  const running = useTestList({ filter: 'running', page: 0, size: 20 })
  // 끝난 테스트는 목록에서 먼저 빠지므로, 끝났다는 소식을 받을 때까지 따로 기억함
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
    // ticks 는 제자리에서 늘어나므로 version 으로 변화를 앎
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
      // 보고 있던 화면은 그 자리에서 리포트로 바뀜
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
    // 소식은 한 번만: 끝난 순간에 보고 있던 화면을 기준으로 함
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [report, status, test, live.connection])

  return null
}
