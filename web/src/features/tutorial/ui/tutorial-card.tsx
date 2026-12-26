import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query'
import { useEffect, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { api, isActive, PRACTICE_ENV, type ScriptValidation } from '@/shared/api'
import { serverText, tx } from '@/shared/i18n'
import { fmtCompact, fmtInt, fmtMs, fmtPct, ratio } from '@/shared/lib'
import { Alert, Button, Markdown } from '@/shared/ui'
import { useAgents } from '@/entities/agent'
import { scriptKeys, validateScriptKey } from '@/entities/script'
import { useTest } from '@/entities/test-run'
import { practiceScript, readReport, SCRIPT_PATH, STEPS, testIdFromPath, type StepId } from '../model/steps'
import type { Tutorial } from '../model/use-tutorial'
import { useStepTarget } from '../model/use-step-target'

interface StepView {
  title: string
  body: ReactNode
  /** Whether this step is done. If not, "Skip" is shown instead of "Next" */
  done: boolean
  /** Another button to put in place of Next */
  action?: ReactNode
  /** Step to go to when skipped (the next one by default) */
  skipTo?: StepId
}

/**
 * Guide card with which the AI assistant goes through the real screens and does a first test together with the user.
 * The user does the pressing, and the card changes its explanation according to the result.
 */
export function TutorialCard({ tutorial: t, onAsk }: { tutorial: Tutorial; onAsk?: () => void }) {
  const side = useStepTarget(t.step, t.onPage)
  useEffect(() => {
    document.body.classList.add('tutorial-open')
    return () => document.body.classList.remove('tutorial-open')
  }, [])

  return (
    <aside className={`tutorial${side === 'left' ? ' tutorial--left' : ''}`} aria-label={tx('tutorial.title')}>
      <header className="tutorial__head">
        <strong>{tx('tutorial.title')}</strong>
        <span className="tutorial__count">{tx('tutorial.progress', { n: t.index + 1, total: STEPS.length })}</span>
        <Button size="sm" variant="ghost" onClick={t.close} aria-label={tx('tutorial.close')} title={tx('tutorial.close')}>
          ✕
        </Button>
      </header>
      <div className="tutorial__bar" aria-hidden>
        <div style={{ width: `${((t.index + 1) / STEPS.length) * 100}%` }} />
      </div>
      <Step key={t.step} tutorial={t} onAsk={onAsk} />
    </aside>
  )
}

function Step(p: { tutorial: Tutorial; onAsk?: () => void }) {
  switch (p.tutorial.step) {
    case 'welcome':
      return <Frame {...p} view={{ title: tx('tutorial.welcomeTitle'), body: <Markdown text={tx('tutorial.welcomeBody')} />, done: true }} />
    case 'agents':
      return <AgentsStep {...p} />
    case 'script':
      return <ScriptStep {...p} />
    case 'validate':
      return <ValidateStep {...p} />
    case 'start':
      return <StartStep {...p} />
    case 'watch':
    case 'report':
      return <RunStep {...p} />
    case 'next':
      return (
        <Frame
          {...p}
          view={{
            title: tx('tutorial.nextTitle'),
            body: <Markdown text={tx('tutorial.nextBody')} />,
            done: true,
            action: <Button variant="primary" onClick={p.tutorial.close}>{tx('tutorial.finish')}</Button>,
          }}
        />
      )
  }
}

function Frame({ tutorial: t, onAsk, view }: { tutorial: Tutorial; onAsk?: () => void; view: StepView }) {
  return (
    <>
      <div className="tutorial__body" aria-live="polite">
        <h2>{view.title}</h2>
        {t.onPage ? view.body : <p>{tx('tutorial.elsewhere')}</p>}
      </div>
      <footer className="tutorial__foot">
        {t.index > 0 && <Button size="sm" variant="ghost" onClick={t.back}>{tx('tutorial.back')}</Button>}
        {onAsk && <Button size="sm" variant="ghost" onClick={onAsk}>{tx('tutorial.ask')}</Button>}
        <span className="tutorial__foot-main">
          {!t.onPage ? (
            <Button variant="primary" onClick={() => t.goTo(t.step)}>{tx('tutorial.goToPage')}</Button>
          ) : (
            <>
              {!view.done && (
                <Button variant="ghost" onClick={() => (view.skipTo ? t.goTo(view.skipTo) : t.next())}>{tx('tutorial.skip')}</Button>
              )}
              {view.action ?? (view.done && <Button variant="primary" onClick={t.next}>{t.index === 0 ? tx('tutorial.begin') : tx('tutorial.next')}</Button>)}
            </>
          )}
        </span>
      </footer>
    </>
  )
}

type StepProps = { tutorial: Tutorial; onAsk?: () => void }

function AgentsStep(p: StepProps) {
  const agents = useAgents(2000)
  const list = agents.data ?? []
  const online = list.filter((a) => a.state !== 'offline')
  const ready = online.filter((a) => a.approved && a.state === 'ready').length
  const waiting = online.some((a) => !a.approved)
  return (
    <Frame
      {...p}
      view={{
        title: tx('tutorial.agentsTitle'),
        done: ready > 0,
        body: (
          <>
            <Markdown text={tx('tutorial.agentsBody')} />
            {agents.isPending ? null : ready > 0 ? (
              <Alert tone="good">{tx('tutorial.agentsReady', { n: ready })}</Alert>
            ) : waiting ? (
              <Alert tone="warning">{tx('tutorial.agentsNeedApproval')}</Alert>
            ) : online.length > 0 ? (
              <Alert>{tx('tutorial.agentsBusy')}</Alert>
            ) : (
              <>
                <Alert tone="warning">{tx('tutorial.agentsNone')}</Alert>
                <Markdown text={`\`\`\`\nsgrinder agent --controller ${location.origin}\n\`\`\``} />
              </>
            )}
          </>
        ),
      }}
    />
  )
}

function ScriptStep(p: StepProps) {
  const qc = useQueryClient()
  const create = useMutation({
    mutationFn: async () => {
      const content = practiceScript({
        url: tx('tutorial.codeUrl'),
        run: tx('tutorial.codeRun'),
        check: tx('tutorial.codeCheck'),
        sleep: tx('tutorial.codeSleep'),
      })
      // Repeating the tutorial with the same content must not add revisions. An edited script stays as an earlier revision
      const exists = (await api.listScripts()).some((s) => s.path === SCRIPT_PATH)
      if (exists && (await api.getScript(SCRIPT_PATH)).content === content) return
      await api.saveScript(SCRIPT_PATH, content, tx('tutorial.commitMessage'))
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: scriptKeys.all })
      p.tutorial.next()
    },
  })
  return (
    <Frame
      {...p}
      view={{
        title: tx('tutorial.scriptTitle'),
        done: true,
        body: (
          <>
            <Markdown text={tx('tutorial.scriptBody', { path: SCRIPT_PATH })} />
            {create.error && <Alert tone="critical">{serverText(create.error.message)}</Alert>}
          </>
        ),
        action: (
          <Button variant="primary" disabled={create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? tx('common.saving') : tx('tutorial.scriptCreate')}
          </Button>
        ),
      }}
    />
  )
}

function ValidateStep(p: StepProps) {
  // The validate button is inside the editor, so read the result of its call from the cache
  const runs = useMutationState({
    filters: { mutationKey: validateScriptKey },
    select: (m) => ({
      practice: ((m.state.variables as { content?: string } | undefined)?.content ?? '').includes(PRACTICE_ENV),
      result: m.state.data as ScriptValidation | undefined,
      failed: m.state.status === 'error',
    }),
  }).filter((r) => r.practice)
  const last = runs.at(-1)
  const ok = last?.result?.ok === true
  return (
    <Frame
      {...p}
      view={{
        title: tx('tutorial.validateTitle'),
        done: ok,
        body: ok ? (
          <>
            <Alert tone="good">{tx('tutorial.validateOk')}</Alert>
            <Markdown text={tx('tutorial.validateOkBody')} />
          </>
        ) : (
          <>
            <Markdown text={tx('tutorial.validateBody')} />
            {(last?.failed || last?.result) && <Alert tone="critical">{tx('tutorial.validateFailed')}</Alert>}
          </>
        ),
      }}
    />
  )
}

function StartStep(p: StepProps) {
  const { tutorial: t } = p
  const { pathname } = useLocation()
  // Saving leads to the new-test screen. Go to the next step only for a test made from the tutorial script
  const id = testIdFromPath(pathname)
  const test = useTest(id)
  // Leave out the test just viewed (t.testId): right after pressing "Back" or "Run again" it is still that screen
  const mine = !!id && id !== t.testId && test.data?.config.script_path === SCRIPT_PATH
  const { goTo } = t
  useEffect(() => {
    if (mine) goTo('watch', id)
  }, [mine, id, goTo])
  return (
    <Frame
      {...p}
      view={{ title: tx('tutorial.startTitle'), done: false, skipTo: 'next', body: <Markdown text={tx('tutorial.startBody')} /> }}
    />
  )
}

/** The step that watches the run and the one that reads the result. Both look at the same test */
function RunStep(p: StepProps) {
  const { tutorial: t } = p
  const query = useTest(t.testId, { poll: true })
  const test = query.data
  const watching = t.step === 'watch'
  const again = <Button variant="primary" onClick={() => t.goTo('start')}>{tx('tutorial.runAgain')}</Button>
  const title = watching ? tx('tutorial.watchTitle') : tx('tutorial.reportTitle')

  if (!t.testId || query.isError)
    return <Frame {...p} view={{ title, done: false, skipTo: 'next', body: <p>{tx('tutorial.noTest')}</p>, action: again }} />
  if (!test) return <Frame {...p} view={{ title, done: false, skipTo: 'next', body: <p>{tx('common.loading')}</p> }} />

  if (test.status === 'ready' || test.status === 'scheduled')
    return <Frame {...p} view={{ title, done: false, skipTo: 'next', body: <Markdown text={tx('tutorial.watchReady')} /> }} />

  if (isActive(test.status))
    return (
      <Frame
        {...p}
        view={{ title: tx('tutorial.watchTitle'), done: false, skipTo: 'next', body: <Markdown text={tx('tutorial.watchBody')} /> }}
      />
    )

  if (!test.report || test.status === 'failed' || test.status === 'canceled')
    return (
      <Frame
        {...p}
        view={{
          title,
          done: false,
          skipTo: 'next',
          body: (
            <>
              <Alert tone="critical">{serverText(test.error ?? '') || tx('tutorial.runFailed')}</Alert>
              <Markdown text={tx('tutorial.runFailedBody')} />
            </>
          ),
          action: again,
        }}
      />
    )

  if (watching)
    return (
      <Frame
        {...p}
        view={{
          title: tx('tutorial.watchDone'),
          done: true,
          body: <Markdown text={tx('tutorial.watchDoneBody')} />,
        }}
      />
    )

  const r = readReport(test.report, test.config)
  if (r.outcome === 'all-failed')
    return (
      <Frame
        {...p}
        view={{
          title,
          done: false,
          skipTo: 'next',
          body: <Markdown text={tx('tutorial.reportAllFailed', { requests: fmtInt(r.requests), errors: fmtInt(r.errors) })} />,
          action: again,
        }}
      />
    )
  const lines = [
    tx('tutorial.reportTps', { tps: fmtCompact(r.tps) }) +
      (r.expected === null ? '' : ` ${tx('tutorial.reportExpected', { vusers: fmtInt(r.vusers), expected: fmtCompact(r.expected) })}`),
    tx('tutorial.reportP95', { p95: fmtMs(r.p95) }),
    r.outcome === 'good'
      ? tx('tutorial.reportNoErrors', { requests: fmtInt(r.requests) })
      : tx('tutorial.reportSomeErrors', { requests: fmtInt(r.requests), errors: fmtInt(r.errors), pct: fmtPct(ratio(r.errors, r.requests)) }),
  ]
  return (
    <Frame
      {...p}
      view={{
        title,
        done: true,
        body: <Markdown text={`${tx('tutorial.reportIntro')}\n\n${lines.map((l) => `- ${l}`).join('\n')}\n\n${tx('tutorial.reportOutro')}`} />,
      }}
    />
  )
}
