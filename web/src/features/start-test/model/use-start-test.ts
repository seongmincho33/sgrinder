import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, type CreateTestRequest } from '@/shared/api'
import { testKeys } from '@/entities/test-run'

/** Save and start (or schedule, if a time is set). */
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

/** Run a test that was only saved (ready). Schedules it if scheduledAt is set. */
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

/** Edit a test that was only saved (ready) */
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
