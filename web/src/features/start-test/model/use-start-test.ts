import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, type CreateTestRequest, type OptionOverrides } from '@/shared/api'
import { testKeys } from '@/entities/test-run'

export function useStartTest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (req: CreateTestRequest) => api.createTest(req),
    onSuccess: (t) => {
      qc.setQueryData(testKeys.detail(t.id), t)
      void qc.invalidateQueries({ queryKey: testKeys.list() })
    },
  })
}

/** 폼 입력(문자열) → 덮어쓸 옵션. 빈 칸은 스크립트 값을 그대로 씀. */
export interface OverrideInputs {
  vusers: string
  duration: string
  ramp_up: string
  iterations: string
}

export const emptyOverrides: OverrideInputs = { vusers: '', duration: '', ramp_up: '', iterations: '' }

export function toOverrides(i: OverrideInputs): { ok: true; value: OptionOverrides } | { ok: false; error: string } {
  const v: OptionOverrides = {}
  const int = (s: string, name: string) => {
    const n = Number(s)
    if (!Number.isInteger(n) || n < 1) throw new Error(`${name}는 1 이상의 정수여야 합니다`)
    return n
  }
  try {
    if (i.vusers.trim()) v.vusers = int(i.vusers.trim(), 'vuser 수')
    if (i.iterations.trim()) v.iterations = int(i.iterations.trim(), '반복 횟수')
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
  if (i.duration.trim()) v.duration = i.duration.trim()
  if (i.ramp_up.trim()) v.ramp_up = i.ramp_up.trim()
  return { ok: true, value: v }
}
