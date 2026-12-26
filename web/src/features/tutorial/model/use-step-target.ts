import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { clearPointers, pointAt, waitForTarget } from '@/shared/screen'
import type { StepId } from './steps'

/** The element to press or look at in each step (data-ui name) */
const TARGET: Partial<Record<StepId, string>> = {
  validate: 'script-validate',
  start: 'test-save-run',
  watch: 'run-status',
  report: 'report-kpis',
}

/**
 * Points at this step's element with the same outline as the AI assistant. There is no bubble, because the guide card has the explanation.
 * Returns 'left' if the element is on the right of the screen, so that the guide card does not cover it.
 */
export function useStepTarget(step: StepId, onPage: boolean): 'left' | 'right' {
  const name = onPage ? TARGET[step] : undefined
  const { pathname, search } = useLocation()
  const [placed, setPlaced] = useState<{ name: string; side: 'left' | 'right' } | null>(null)

  // Changing the address clears the outline, so point again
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
      // The element appears only after the screen has received its data
      while (!el && !stopped) el = await waitForTarget(name)
      if (stopped) return
      // On narrow screens the guide card covers the lower part, so scroll it to the top. On wide ones move only as far as needed, to keep what is around it (the script, for example)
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
