import { useMutation } from '@tanstack/react-query'
import { api, type EnvVar, type TargetHost } from '@/shared/api'
import { validateScriptKey } from '@/entities/script'

/** vuser 1명으로 한 번 실행해 보는 검증 (nGrinder 의 Validate). */
export const useValidateScript = () =>
  useMutation({
    mutationKey: validateScriptKey,
    mutationFn: ({ content, hosts, path, env, param }: { content: string; hosts: TargetHost[]; path?: string; env?: EnvVar[]; param?: string }) =>
      api.validateScript(content, hosts, { path, env, param }),
  })
