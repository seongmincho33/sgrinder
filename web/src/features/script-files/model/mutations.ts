import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { scriptKeys } from '@/entities/script'

const useInvalidate = () => {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: scriptKeys.all })
}

export function useCreateFolder() {
  const done = useInvalidate()
  return useMutation({ mutationFn: (path: string) => api.createFolder(path), onSuccess: done })
}

export function useDeleteScripts() {
  const done = useInvalidate()
  return useMutation({ mutationFn: (paths: string[]) => api.deleteScripts(paths), onSuccess: done })
}

/** 리소스(CSV, JSON, 라이브러리 등)를 저장소에 올림. 텍스트 파일만. */
export function useUploadFiles() {
  const done = useInvalidate()
  return useMutation({
    mutationFn: async ({ folder, files }: { folder: string; files: File[] }) => {
      for (const f of files) {
        if (f.size > 5 * 1024 * 1024) throw new Error(`${f.name}: 5MB 를 넘는 파일은 올릴 수 없습니다`)
        await api.saveScript(`${folder ? `${folder}/` : ''}${f.name}`, await f.text(), `${f.name} 업로드`)
      }
    },
    onSuccess: done,
  })
}
