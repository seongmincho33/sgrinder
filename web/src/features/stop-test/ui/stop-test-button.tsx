import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { testKeys } from '@/entities/test-run'
import { tx } from '@/shared/i18n'
import { Button } from '@/shared/ui'

/**
 * 두 번 눌러야 멈춤(브라우저 confirm 창 없이). 멈추면 새 반복을 시작하지 않고,
 * 진행 중 요청은 graceful_stop 동안 기다린 뒤 끊습니다.
 */
export function StopTestButton({
  id,
  disabled,
  scheduled,
  prominent,
  size,
}: {
  id: string
  disabled?: boolean
  scheduled?: boolean
  /** 실행 중 화면의 비상 버튼: 처음부터 빨간색 */
  prominent?: boolean
  size?: 'sm'
}) {
  const qc = useQueryClient()
  const [armed, setArmed] = useState(false)
  const stop = useMutation({
    mutationFn: () => api.stopTest(id),
    onSettled: () => qc.invalidateQueries({ queryKey: testKeys.all }),
  })
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])

  return (
    <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
      {stop.error && <span style={{ color: 'var(--critical-text)', fontSize: 13 }}>{stop.error.message}</span>}
      <Button
        variant={armed || prominent ? 'danger' : 'default'}
        className={prominent ? 'stop-btn--prominent' : undefined}
        size={size}
        data-ui={prominent ? 'run-stop' : undefined}
        disabled={disabled || stop.isPending}
        onClick={() => (armed ? (setArmed(false), stop.mutate()) : setArmed(true))}
      >
        {stop.isPending
          ? tx('stopTest.requesting')
          : armed
            ? scheduled
              ? tx('stopTest.reallyCancel')
              : tx('stopTest.clickAgainToStop')
            : scheduled
              ? tx('stopTest.cancelSchedule')
              : prominent
                ? tx('stopTest.stopTest')
                : tx('common.stopTest')}
      </Button>
    </span>
  )
}
