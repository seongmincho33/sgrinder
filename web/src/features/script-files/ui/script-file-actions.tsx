import { useEffect, useRef, useState } from 'react'
import { tx } from '@/shared/i18n'
import { Button } from '@/shared/ui'
import { useCreateFolder, useDeleteScripts, useUploadFiles } from '../model/mutations'

/** Create a folder, upload files, delete the selection. */
export function ScriptFileActions({ folder, selected, onDeleted }: { folder: string; selected: string[]; onDeleted(): void }) {
  const mk = useCreateFolder()
  const up = useUploadFiles()
  const del = useDeleteScripts()
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const [armed, setArmed] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])
  const err = mk.error ?? up.error ?? del.error

  return (
    <span className="toolbar">
      {err && <span style={{ color: 'var(--critical-text)', fontSize: 13 }}>{err.message}</span>}
      {naming ? (
        <>
          <input
            className="input"
            autoFocus
            placeholder={tx('scriptFiles.folderName')}
            aria-label={tx('scriptFiles.folderName')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && name.trim())
                mk.mutate(`${folder ? `${folder}/` : ''}${name.trim()}`, { onSuccess: () => (setNaming(false), setName('')) })
              if (e.key === 'Escape') setNaming(false)
            }}
          />
          <Button size="sm" variant="ghost" onClick={() => setNaming(false)}>{tx('common.cancel')}</Button>
        </>
      ) : (
        <Button size="sm" data-ui="script-new-folder" onClick={() => setNaming(true)}>{tx('scriptFiles.createFolder')}</Button>
      )}
      <Button size="sm" data-ui="script-upload" disabled={up.isPending} onClick={() => file.current?.click()}>
        {up.isPending ? tx('scriptFiles.uploading') : tx('scriptFiles.uploadFiles')}
      </Button>
      <input
        ref={file}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          if (files.length) up.mutate({ folder, files })
        }}
      />
      <Button
        size="sm"
        variant={armed ? 'danger' : 'default'}
        data-ui="script-delete"
        disabled={!selected.length || del.isPending}
        onClick={() => (armed ? (setArmed(false), del.mutate(selected, { onSuccess: onDeleted })) : setArmed(true))}
      >
        {armed ? tx('common.reallyDelete', { n: selected.length }) : tx('common.deleteSelected', { n: selected.length ? ` (${selected.length})` : '' })}
      </Button>
    </span>
  )
}
