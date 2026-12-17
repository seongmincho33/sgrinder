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
    // 진행 중인 테스트가 있을 때만 자주 새로고침
    refetchInterval: (query) => (query.state.data?.items.some((t) => isActive(t.status)) ? 2000 : 15000),
  })
}

export function useTest(id: string) {
  return useQuery({
    queryKey: testKeys.detail(id),
    queryFn: () => api.getTest(id),
  })
}
