import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api, isActive, type TestListQuery } from '@/shared/api'

export const testKeys = {
  all: ['tests'] as const,
  list: (q: TestListQuery) => [...testKeys.all, 'list', q] as const,
  detail: (id: string) => [...testKeys.all, 'detail', id] as const,
}

export function useTestList(q: TestListQuery) {
  return useQuery({
    queryKey: testKeys.list(q),
    queryFn: () => api.listTests(q),
    placeholderData: keepPreviousData,
    // Refresh often only while a test is running
    refetchInterval: (query) => (query.state.data?.items.some((t) => isActive(t.status)) ? 2000 : 15000),
  })
}

/** poll: while the test runs, keep re-reading until it ends (the live screen uses a WebSocket and does not need this) */
export function useTest(id: string | null | undefined, o: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: testKeys.detail(id ?? ''),
    queryFn: () => api.getTest(id!),
    enabled: !!id,
    refetchInterval: (query) => {
      const s = query.state.data?.status
      return o.poll && s && (isActive(s) || s === 'ready' || s === 'scheduled') ? 1000 : false
    },
  })
}

/** Finished runs of the same script, newest first. Used for trends, comparison and capacity estimates */
export function useScriptRuns(scriptPath: string | null | undefined, size = 30) {
  return useQuery({
    queryKey: testKeys.list({ script: scriptPath ?? '', filter: 'done', size, page: 0 }),
    queryFn: () => api.listTests({ script: scriptPath ?? '', filter: 'done', size, page: 0 }),
    enabled: !!scriptPath,
    staleTime: 10_000,
  })
}
