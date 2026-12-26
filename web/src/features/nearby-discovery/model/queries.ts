import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { discoveryApi, type DiscoveryOverview } from '@/shared/api'
import { API_MODE } from '@/shared/config'

const OVERVIEW = ['discovery', 'overview'] as const

export function useDiscoveryOverview() {
  return useQuery({ queryKey: OVERVIEW, queryFn: discoveryApi.overview, enabled: API_MODE === 'http', refetchInterval: 5000 })
}

export function useSetDiscoveryEnabled() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: discoveryApi.setEnabled,
    onSuccess: (r) => qc.setQueryData<DiscoveryOverview>(OVERVIEW, (o) => (o ? { ...o, enabled: r.enabled } : o)),
  })
}

/** Re-reads every second while a scan is running */
export function useScan(id: string | null) {
  return useQuery({
    queryKey: ['discovery', 'scan', id],
    queryFn: () => discoveryApi.get(id!),
    enabled: API_MODE === 'http' && !!id,
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 1000 : false),
  })
}

/** Fetches a newer list of known flaws and compares again */
export function useUpdateFlaws() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: discoveryApi.updateFlaws,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['discovery'] }),
  })
}

export function useStartScan() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: discoveryApi.start,
    onSuccess: (s) => {
      qc.setQueryData(['discovery', 'scan', s.id], s)
      void qc.invalidateQueries({ queryKey: OVERVIEW })
    },
  })
}
