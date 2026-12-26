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
    /* 없거나 깨짐 */
  }
  return INITIAL
}

/**
 * AI 도우미 튜토리얼의 진행 상태. 새로 고쳐도 이어지게 이 브라우저에 저장합니다.
 * 문구가 정해져 있어서 Claude API 키가 없어도 됩니다.
 */
export function useTutorial() {
  const nav = useNavigate()
  const loc = useLocation()
  const [saved, setSaved] = useState<Saved>(load)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE, JSON.stringify(saved))
    } catch {
      /* 저장소를 못 쓰면 이 탭에서만 이어짐 */
    }
  }, [saved])

  const target = stepPath(saved.step, saved.testId, tx('tutorial.testName'))

  /** 단계를 옮기고, 그 단계의 화면이 정해져 있으면 그 화면으로 감 */
  const goTo = useCallback(
    (step: StepId, testId: string | null = saved.testId) => {
      setSaved({ active: true, step, testId })
      const path = stepPath(step, testId, tx('tutorial.testName'))
      if (path) void nav(path)
    },
    [nav, saved.testId],
  )

  // /?tutorial=1 로 들어오면 처음부터. 주소에서 지워서 새로 고쳐도 다시 시작하지 않게 함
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
    /** 도중에 닫았으면 이어서 할 수 있음 */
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
