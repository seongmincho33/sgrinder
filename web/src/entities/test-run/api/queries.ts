import { useQuery } from '@tanstack/react-query'
import { api, isActive } from '@/shared/api'

export const testKeys = {
  all: ['tests'] as const,
  list: () => [...testKeys.all, 'list'] as const,
  detail: (id: string) => [...testKeys.all, 'detail', id] as const,
}

export function useTestList() {
  return useQuery({
    queryKey: testKeys.list(),
    queryFn: () => api.listTests(),
    // 진행 중인 테스트가 있을 때만 자주 새로고침
    refetchInterval: (q) => (q.state.data?.some((t) => isActive(t.status)) ? 2000 : 15000),
  })
}

export function useTest(id: string) {
  return useQuery({
    queryKey: testKeys.detail(id),
    queryFn: () => api.getTest(id),
  })
}
