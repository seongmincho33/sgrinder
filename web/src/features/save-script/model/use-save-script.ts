import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { scriptKeys } from '@/entities/script'

/** 저장할 때마다 리비전이 하나 늘어남 (nGrinder 의 SVN 커밋과 같음). */
export function useSaveScript() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { path: string; content: string; message: string }) => api.saveScript(v.path, v.content, v.message),
    onSuccess: () => qc.invalidateQueries({ queryKey: scriptKeys.all }),
  })
}
