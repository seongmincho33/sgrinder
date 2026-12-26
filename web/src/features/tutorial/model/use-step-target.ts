import { useEffect, useState } from 'react'
import type { StepId } from './steps'

/** 단계마다 눌러야 하거나 봐야 할 화면 요소 (data-ui 이름) */
const TARGET: Partial<Record<StepId, string>> = {
  validate: 'script-validate',
  start: 'test-save-run',
  watch: 'run-status',
  report: 'report-kpis',
}

/**
 * 이 단계의 요소에 테두리를 두르고 보이는 곳으로 스크롤합니다.
 * 요소가 화면 오른쪽에 있으면 'left' 를 돌려줘서 안내 카드가 가리지 않게 합니다.
 */
export function useStepTarget(step: StepId, onPage: boolean): 'left' | 'right' {
  const name = onPage ? TARGET[step] : undefined
  const [placed, setPlaced] = useState<{ name: string; side: 'left' | 'right' } | null>(null)

  useEffect(() => {
    if (!name) return
    let el: HTMLElement | null = null
    const place = () => {
      if (!el) return
      const r = el.getBoundingClientRect()
      setPlaced({ name, side: r.left + r.width / 2 > innerWidth / 2 && r.width < innerWidth / 2 ? 'left' : 'right' })
    }
    // 화면이 데이터를 받은 뒤에야 요소가 생기고, 다시 그려지면 바뀔 수도 있음
    const find = () => {
      const now = document.querySelector<HTMLElement>(`[data-ui="${name}"]`)
      if (now === el) return
      el?.classList.remove('tutorial-target')
      el = now
      if (!el) return
      el.classList.add('tutorial-target')
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
      // 좁은 화면에서는 아래쪽을 안내 카드가 덮으므로 위쪽으로 올리고, 넓으면 보일 만큼만 움직여 주변 내용(스크립트 등)을 남김
      el.scrollIntoView({ block: innerWidth <= 860 ? 'start' : 'nearest', behavior: reduced ? 'auto' : 'smooth' })
      place()
    }
    find()
    const timer = setInterval(find, 250)
    addEventListener('resize', place)
    return () => {
      clearInterval(timer)
      removeEventListener('resize', place)
      el?.classList.remove('tutorial-target')
    }
  }, [name])

  return placed && placed.name === name ? placed.side : 'right'
}
