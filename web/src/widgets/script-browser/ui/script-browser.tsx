import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useScripts } from '@/entities/script'
import { CreateScriptForm } from '@/features/create-script'
import { ScriptFileActions } from '@/features/script-files'
import { Alert, Button, Empty } from '@/shared/ui'
import { fmtBytes, fmtDateTime } from '@/shared/lib'

/** 스크립트 저장소: 폴더 이동, 새 스크립트, 폴더 만들기, 리소스 올리기, 선택 삭제. */
export function ScriptBrowser({ folder, onFolder }: { folder: string; onFolder(f: string): void }) {
  const nav = useNavigate()
  const { data, error, isPending } = useScripts()
  const [creating, setCreating] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const prefix = folder ? `${folder}/` : ''
  const entries = (data ?? []).filter((e) => e.path.startsWith(prefix) && !e.path.slice(prefix.length).includes('/') && e.path !== folder)
  entries.sort((a, b) => (a.kind === b.kind ? a.path.localeCompare(b.path) : a.kind === 'dir' ? -1 : 1))
  const crumbs = folder ? folder.split('/') : []
  const go = (f: string) => (setSelected(new Set()), onFolder(f))
  const toggle = (p: string) => {
    const s = new Set(selected)
    if (s.has(p)) s.delete(p)
    else s.add(p)
    setSelected(s)
  }

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className="toolbar">
        <nav className="page__crumb" style={{ margin: 0, fontSize: 14 }} aria-label="폴더 경로">
          <a href="#" onClick={(e) => (e.preventDefault(), go(''))}>
            scripts
          </a>
          {crumbs.map((c, i) => (
            <span key={i}>
              {' / '}
              <a href="#" onClick={(e) => (e.preventDefault(), go(crumbs.slice(0, i + 1).join('/')))}>
                {c}
              </a>
            </span>
          ))}
        </nav>
        <span style={{ marginLeft: 'auto' }} className="toolbar">
          <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
            새 스크립트
          </Button>
          <ScriptFileActions folder={folder} selected={[...selected]} onDeleted={() => setSelected(new Set())} />
        </span>
      </div>

      {creating && (
        <CreateScriptForm folder={folder} onCancel={() => setCreating(false)} onCreated={(p) => nav(`/scripts/edit?path=${encodeURIComponent(p)}`)} />
      )}

      {error ? (
        <Alert tone="critical">{error.message}</Alert>
      ) : isPending ? (
        <Empty>불러오는 중…</Empty>
      ) : !entries.length ? (
        <Empty>빈 폴더입니다.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th />
                <th>이름</th>
                <th>마지막 커밋</th>
                <th className="num">리비전</th>
                <th className="num">크기</th>
                <th>수정</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => {
                const name = e.path.slice(prefix.length)
                return (
                  <tr key={e.path}>
                    <td>
                      <input type="checkbox" aria-label={`${name} 선택`} checked={selected.has(e.path)} onChange={() => toggle(e.path)} />
                    </td>
                    <td>
                      {e.kind === 'dir' ? (
                        <a href="#" onClick={(ev) => (ev.preventDefault(), go(e.path))}>
                          📁 {name}/
                        </a>
                      ) : (
                        <Link to={`/scripts/edit?path=${encodeURIComponent(e.path)}`}>{name}</Link>
                      )}
                    </td>
                    <td className="card__sub">{e.kind === 'file' ? e.message : ''}</td>
                    <td className="num">{e.kind === 'file' ? `r${e.revision}` : ''}</td>
                    <td className="num">{e.kind === 'file' ? fmtBytes(e.size) : ''}</td>
                    <td>{e.kind === 'file' ? fmtDateTime(e.modified_at_unix_ms) : ''}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
