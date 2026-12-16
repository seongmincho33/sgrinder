import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { assistantApi, type AssistantSettings } from '@/shared/api'
import { API_MODE } from '@/shared/config'

const KEY = ['assistant', 'settings'] as const

/** AI 도우미 설정. 목업 모드에는 컨트롤러가 없어서 부르지 않습니다. */
export function useAssistantSettings() {
  return useQuery({
    queryKey: KEY,
    queryFn: assistantApi.getSettings,
    enabled: API_MODE === 'http',
    staleTime: 30_000,
  })
}

export function useSaveAssistantSettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: assistantApi.saveSettings,
    onSuccess: (r) => qc.setQueryData<AssistantSettings>(KEY, r.settings),
  })
}

export function useDeleteAssistantKey() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: assistantApi.deleteKey,
    onSuccess: (s) => qc.setQueryData<AssistantSettings>(KEY, s),
  })
}
