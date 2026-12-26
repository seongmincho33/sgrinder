import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { scriptKeys } from '@/entities/script'
import { tx } from '@/shared/i18n'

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

/** Uploads a resource (CSV, JSON, library and so on) to the script storage. Text files only. */
export function useUploadFiles() {
  const done = useInvalidate()
  return useMutation({
    mutationFn: async ({ folder, files }: { folder: string; files: File[] }) => {
      for (const f of files) {
        if (f.size > 5 * 1024 * 1024) throw new Error(tx('scriptFiles.filesOver5MbCant', { name: f.name }))
        await api.saveScript(`${folder ? `${folder}/` : ''}${f.name}`, await f.text(), tx('scriptFiles.uploadName', { name: f.name }))
      }
    },
    onSuccess: done,
  })
}
