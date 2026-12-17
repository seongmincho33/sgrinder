import { useEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui'
import { useCreateFolder, useDeleteScripts, useUploadFiles } from '../model/mutations'

/** 폴더 만들기, 파일 올리기, 선택 삭제. */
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
            placeholder="폴더 이름"
            aria-label="폴더 이름"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && name.trim())
                mk.mutate(`${folder ? `${folder}/` : ''}${name.trim()}`, { onSuccess: () => (setNaming(false), setName('')) })
              if (e.key === 'Escape') setNaming(false)
            }}
          />
          <Button size="sm" variant="ghost" onClick={() => setNaming(false)}>
            취소
          </Button>
        </>
      ) : (
        <Button size="sm" onClick={() => setNaming(true)}>
          폴더 만들기
        </Button>
      )}
      <Button size="sm" disabled={up.isPending} onClick={() => file.current?.click()}>
        {up.isPending ? '올리는 중…' : '파일 올리기'}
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
        disabled={!selected.length || del.isPending}
        onClick={() => (armed ? (setArmed(false), del.mutate(selected, { onSuccess: onDeleted })) : setArmed(true))}
      >
        {armed ? `${selected.length}개 정말 삭제` : `선택 삭제${selected.length ? ` (${selected.length})` : ''}`}
      </Button>
    </span>
  )
}
