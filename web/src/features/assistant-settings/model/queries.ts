import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { assistantApi, type AssistantSettings } from '@/shared/api'
import { API_MODE } from '@/shared/config'

const KEY = ['assistant', 'settings'] as const

/** AI assistant settings. Not called in mock mode, where there is no controller. */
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
