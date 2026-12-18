import { useQuery } from '@tanstack/react-query'
import { api } from '@/shared/api'

export const envKeys = { all: ['env'] as const }

/** 전역 변수·비밀값 (비밀값은 이름과 끝 두 글자만) */
export function useGlobalEnv() {
  return useQuery({ queryKey: envKeys.all, queryFn: () => api.listEnv() })
}
