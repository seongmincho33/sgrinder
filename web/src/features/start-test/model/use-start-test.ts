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
