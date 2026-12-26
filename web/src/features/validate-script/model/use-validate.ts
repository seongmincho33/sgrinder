import { useMutation } from '@tanstack/react-query'
import { api, type EnvVar, type TargetHost } from '@/shared/api'
import { validateScriptKey } from '@/entities/script'

/** Validation that runs once with 1 vuser (nGrinder's Validate). */
export const useValidateScript = () =>
  useMutation({
    mutationKey: validateScriptKey,
    mutationFn: ({ content, hosts, path, env, param }: { content: string; hosts: TargetHost[]; path?: string; env?: EnvVar[]; param?: string }) =>
      api.validateScript(content, hosts, { path, env, param }),
  })
