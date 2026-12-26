import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { clearPointers, pointAt, waitForTarget } from '@/shared/screen'
import type { StepId } from './steps'

/** 단계마다 눌러야 하거나 봐야 할 화면 요소 (data-ui 이름) */
const TARGET: Partial<Record<StepId, string>> = {
  validate: 'script-validate',
  start: 'test-save-run',
  watch: 'run-status',
  report: 'report-kpis',
}

/**
 * 이 단계의 요소를 AI 도우미와 같은 테두리로 짚습니다. 설명은 안내 카드에 있으므로 말풍선은 없습니다.
 * 요소가 화면 오른쪽에 있으면 'left' 를 돌려줘서 안내 카드가 가리지 않게 합니다.
 */
export function useStepTarget(step: StepId, onPage: boolean): 'left' | 'right' {
  const name = onPage ? TARGET[step] : undefined
  const { pathname, search } = useLocation()
  const [placed, setPlaced] = useState<{ name: string; side: 'left' | 'right' } | null>(null)

  // 주소가 바뀌면 짚은 표시가 지워지므로 다시 짚음
  useEffect(() => {
    if (!name) return
    let el: HTMLElement | null = null
    let stopped = false
    const place = () => {
      if (!el) return
      const r = el.getBoundingClientRect()
      setPlaced({ name, side: r.left + r.width / 2 > innerWidth / 2 && r.width < innerWidth / 2 ? 'left' : 'right' })
    }
    const point = async () => {
      // 화면이 데이터를 받은 뒤에야 요소가 생김
      while (!el && !stopped) el = await waitForTarget(name)
      if (stopped) return
      // 좁은 화면에서는 아래쪽을 안내 카드가 덮으므로 위쪽으로 올리고, 넓으면 보일 만큼만 움직여 주변 내용(스크립트 등)을 남김
      void pointAt([{ target: name }], innerWidth <= 860 ? 'start' : 'nearest')
      place()
    }
    void point()
    addEventListener('resize', place)
    return () => {
      stopped = true
      removeEventListener('resize', place)
      clearPointers()
    }
  }, [name, pathname, search])

  return placed && placed.name === name ? placed.side : 'right'
}
