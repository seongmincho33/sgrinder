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
  const childCount = (dir: string) => (data ?? []).filter((x) => x.kind === 'file' && x.path.startsWith(`${dir}/`)).length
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
          <a href="#" onClick={(e) => (e.preventDefault(), go(''))} aria-current={folder ? undefined : 'page'}>
            모든 스크립트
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
        <Empty>
          {folder ? '빈 폴더입니다.' : '아직 스크립트가 없습니다.'} 오른쪽 위 "새 스크립트"로 URL 만 넣어 바로 만들 수 있습니다.
        </Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>
                  <span className="sr-only">선택</span>
                </th>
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
                    {e.kind === 'file' ? (
                      <>
                        <td className="card__sub">{e.message}</td>
                        <td className="num">r{e.revision}</td>
                        <td className="num">{fmtBytes(e.size)}</td>
                        <td>{fmtDateTime(e.modified_at_unix_ms)}</td>
                      </>
                    ) : (
                      <td colSpan={4} className="card__sub">
                        폴더 · 파일 {childCount(e.path)}개
                      </td>
                    )}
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
