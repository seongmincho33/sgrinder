import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { scriptKeys } from '@/entities/script'

/** Every save adds one revision (the same as an SVN commit in nGrinder). */
export function useSaveScript() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { path: string; content: string; message: string }) => api.saveScript(v.path, v.content, v.message),
    onSuccess: () => qc.invalidateQueries({ queryKey: scriptKeys.all }),
  })
}
