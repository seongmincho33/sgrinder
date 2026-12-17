import { useMutation } from '@tanstack/react-query'
import { api, type TargetHost } from '@/shared/api'

/** vuser 1명으로 한 번 실행해 보는 검증 (nGrinder 의 Validate). */
export const useValidateScript = () =>
  useMutation({
    mutationFn: ({ content, hosts }: { content: string; hosts: TargetHost[] }) => api.validateScript(content, hosts),
  })
