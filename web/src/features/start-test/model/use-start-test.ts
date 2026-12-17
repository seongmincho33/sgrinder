import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, type CreateTestRequest } from '@/shared/api'
import { testKeys } from '@/entities/test-run'

/** 저장하고 시작 (예약 시각이 있으면 예약). */
export function useStartTest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (req: CreateTestRequest) => api.createTest(req),
    onSuccess: (t) => {
      qc.setQueryData(testKeys.detail(t.id), t)
      void qc.invalidateQueries({ queryKey: testKeys.all })
    },
  })
}

/** 저장만 한(ready) 테스트 실행. scheduledAt 이 있으면 예약. */
export function useRunTest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, scheduledAt }: { id: string; scheduledAt?: number | null }) => api.startTest(id, scheduledAt),
    onSuccess: (t) => {
      qc.setQueryData(testKeys.detail(t.id), t)
      void qc.invalidateQueries({ queryKey: testKeys.all })
    },
  })
}

/** 저장만 한(ready) 테스트 고치기 */
export function useUpdateTest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, req }: { id: string; req: CreateTestRequest }) => api.updateTest(id, req),
    onSuccess: (t) => {
      qc.setQueryData(testKeys.detail(t.id), t)
      void qc.invalidateQueries({ queryKey: testKeys.all })
    },
  })
}
