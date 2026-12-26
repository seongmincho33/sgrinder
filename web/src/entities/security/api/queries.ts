import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'

const all = ['security'] as const
const one = (id: string) => [...all, 'check', id] as const

export function useSecurityChecks() {
  return useQuery({
    queryKey: [...all, 'list'],
    queryFn: () => api.listSecurity(),
    refetchInterval: (q) => (q.state.data?.some((c) => c.status === 'running') ? 1500 : false),
  })
}

export function useSecurityCheck(id: string) {
  return useQuery({
    queryKey: one(id),
    queryFn: () => api.getSecurity(id),
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 1000 : false),
  })
}

/** Servers of recent tests (or of one test) and who can check right now. `live` keeps it fresh */
export function useSecurityOptions(test?: string, live = false) {
  return useQuery({
    queryKey: [...all, 'options', test ?? ''],
    queryFn: () => api.securityOptions(test),
    refetchInterval: live ? 3000 : false,
  })
}

export function useStartSecurity() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: api.startSecurity,
    onSuccess: (c) => {
      qc.setQueryData(one(c.id), c)
      void qc.invalidateQueries({ queryKey: [...all, 'list'] })
    },
  })
}

export function useDeleteSecurity() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.deleteSecurity(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...all, 'list'] }),
  })
}
