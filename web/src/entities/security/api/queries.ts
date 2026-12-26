import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type EnvVar } from '@/shared/api'

const key = (id: string) => ['security', id] as const

export function useSecurity(id: string) {
  return useQuery({
    queryKey: key(id),
    queryFn: () => api.getSecurity(id),
    refetchInterval: (q) => (q.state.data?.check?.status === 'running' ? 1000 : false),
  })
}

export function useCheckSecurity(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.checkSecurity(id),
    onSuccess: (s) => qc.setQueryData(key(id), s),
  })
}

export function useSecurityTargets(content: string | undefined, env: EnvVar[]) {
  return useQuery({
    queryKey: ['security-targets', content, env],
    queryFn: () => api.securityTargets(content!, env),
    enabled: !!content,
  })
}
