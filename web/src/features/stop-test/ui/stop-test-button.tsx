import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { testKeys } from '@/entities/test-run'
import { Button } from '@/shared/ui'

/**
 * 두 번 눌러야 멈춤(브라우저 confirm 창 없이). 멈추면 새 반복을 시작하지 않고,
 * 진행 중 요청은 graceful_stop 동안 기다린 뒤 끊습니다.
 */
export function StopTestButton({ id, disabled, scheduled }: { id: string; disabled?: boolean; scheduled?: boolean }) {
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
        variant={armed ? 'danger' : 'default'}
        disabled={disabled || stop.isPending}
        onClick={() => (armed ? (setArmed(false), stop.mutate()) : setArmed(true))}
      >
        {stop.isPending ? '요청 중…' : armed ? (scheduled ? '정말 취소' : '정말 중지') : scheduled ? '예약 취소' : '테스트 중지'}
      </Button>
    </span>
  )
}
