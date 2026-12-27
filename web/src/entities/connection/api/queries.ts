import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'

const all = ['connection'] as const
const one = (id: string) => [...all, 'check', id] as const

export function useConnectionChecks() {
  return useQuery({
    queryKey: [...all, 'list'],
    queryFn: () => api.listConnections(),
    refetchInterval: (q) => (q.state.data?.some((c) => c.status === 'running') ? 1500 : false),
  })
}

export function useConnectionCheck(id: string) {
  return useQuery({
    queryKey: one(id),
    queryFn: () => api.getConnection(id),
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 500 : false),
  })
}

/** Servers of recent tests and who can check right now */
export function useConnectionOptions() {
  return useQuery({ queryKey: [...all, 'options'], queryFn: () => api.connectionOptions(), refetchInterval: 3000 })
}

export function useStartConnection() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: api.startConnection,
    onSuccess: (c) => {
      qc.setQueryData(one(c.id), c)
      void qc.invalidateQueries({ queryKey: [...all, 'list'] })
    },
  })
}

export function useStopConnection() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.stopConnection(id),
    onSuccess: (_, id) => qc.invalidateQueries({ queryKey: one(id) }),
  })
}

export function useDeleteConnection() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.deleteConnection(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...all, 'list'] }),
  })
}
