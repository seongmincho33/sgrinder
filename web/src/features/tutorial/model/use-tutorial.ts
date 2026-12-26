import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { tx } from '@/shared/i18n'
import { onStepPage, stepPath, STEPS, type StepId } from './steps'

const STORAGE = 'sgrinder.tutorial.v1'

interface Saved {
  active: boolean
  step: StepId
  testId: string | null
}

const INITIAL: Saved = { active: false, step: 'welcome', testId: null }

function load(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE) ?? '') as Saved
    if (STEPS.includes(s.step)) return { active: !!s.active, step: s.step, testId: s.testId ?? null }
  } catch {
    /* missing or damaged */
  }
  return INITIAL
}

/**
 * Progress of the AI assistant's tutorial. Stored in this browser so that it survives a reload.
 * Its text is fixed, so it works without a Claude API key.
 */
export function useTutorial() {
  const nav = useNavigate()
  const loc = useLocation()
  const [saved, setSaved] = useState<Saved>(load)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE, JSON.stringify(saved))
    } catch {
      /* if storage is unavailable, it continues only in this tab */
    }
  }, [saved])

  const target = stepPath(saved.step, saved.testId, tx('tutorial.testName'))

  /** Moves to a step, and to its screen if it has one */
  const goTo = useCallback(
    (step: StepId, testId: string | null = saved.testId) => {
      setSaved({ active: true, step, testId })
      const path = stepPath(step, testId, tx('tutorial.testName'))
      if (path) void nav(path)
    },
    [nav, saved.testId],
  )

  // Opening /?tutorial=1 starts from the beginning. Remove it from the address so that a reload does not start over
  const asked = new URLSearchParams(loc.search).has('tutorial')
  const [handled, setHandled] = useState(false)
  if (asked !== handled) {
    setHandled(asked)
    if (asked) setSaved({ ...INITIAL, active: true })
  }
  useEffect(() => {
    if (!asked) return
    const q = new URLSearchParams(loc.search)
    q.delete('tutorial')
    void nav({ pathname: loc.pathname, search: q.toString() }, { replace: true })
  }, [asked, loc.pathname, loc.search, nav])

  const index = STEPS.indexOf(saved.step)
  return {
    ...saved,
    index,
    total: STEPS.length,
    /** Closed halfway, so it can be continued */
    paused: !saved.active && index > 0 && saved.step !== 'next',
    target,
    onPage: onStepPage(target, loc.pathname, loc.search),
    goTo,
    next: () => index < STEPS.length - 1 && goTo(STEPS[index + 1]),
    back: () => index > 0 && goTo(STEPS[index - 1]),
    restart: () => setSaved({ ...INITIAL, active: true }),
    resume: () => goTo(saved.step),
    close: () => setSaved((s) => (s.step === 'next' ? INITIAL : { ...s, active: false })),
  }
}

export type Tutorial = ReturnType<typeof useTutorial>
