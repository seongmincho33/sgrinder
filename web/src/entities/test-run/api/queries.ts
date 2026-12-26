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

/** poll: 실행 중이면 끝날 때까지 새로 읽음 (실시간 화면은 WebSocket 을 쓰므로 필요 없음) */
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

/** 같은 스크립트로 끝난 실행들 (최신 순). 추이·비교·용량 추정에 씀 */
export function useScriptRuns(scriptPath: string | null | undefined, size = 30) {
  return useQuery({
    queryKey: testKeys.list({ script: scriptPath ?? '', filter: 'done', size, page: 0 }),
    queryFn: () => api.listTests({ script: scriptPath ?? '', filter: 'done', size, page: 0 }),
    enabled: !!scriptPath,
    staleTime: 10_000,
  })
}
