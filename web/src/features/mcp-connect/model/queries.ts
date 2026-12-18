import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { mcpApi, type McpSettings } from '@/shared/api'
import { API_MODE } from '@/shared/config'

const KEY = ['mcp', 'settings'] as const

export function useMcpSettings() {
  return useQuery({ queryKey: KEY, queryFn: mcpApi.getSettings, enabled: API_MODE === 'http', refetchInterval: 15_000 })
}

export function useIssueMcpToken() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: mcpApi.issueToken, onSuccess: (r) => qc.setQueryData<McpSettings>(KEY, r.settings) })
}

export function useRevokeMcpToken() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: mcpApi.revokeToken, onSuccess: (s) => qc.setQueryData<McpSettings>(KEY, s) })
}
