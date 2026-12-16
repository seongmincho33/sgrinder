import { useMutation } from '@tanstack/react-query'
import { api } from '@/shared/api'

/** 부하 없이 스크립트만 검증 (CLI 의 `sgrinder check`). */
export const useCheckScript = () => useMutation({ mutationFn: (script: string) => api.checkScript(script) })
