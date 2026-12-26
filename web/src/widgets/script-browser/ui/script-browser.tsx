import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useScripts } from '@/entities/script'
import { CreateScriptForm } from '@/features/create-script'
import { ScriptFileActions } from '@/features/script-files'
import { tx } from '@/shared/i18n'
import { Alert, Button, Empty } from '@/shared/ui'
import { fmtBytes, fmtDateTime } from '@/shared/lib'

/** Script storage: browse folders, new script, create a folder, upload resources, delete the selection. */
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
        <nav className="page__crumb" style={{ margin: 0, fontSize: 14 }} aria-label={tx('scriptBrowser.folderPath')}>
          <a href="#" onClick={(e) => (e.preventDefault(), go(''))} aria-current={folder ? undefined : 'page'}>{tx('scriptBrowser.allScripts')}</a>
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
          <Button size="sm" variant="primary" data-ui="script-new" data-ui-press onClick={() => setCreating(true)}>{tx('common.newScript')}</Button>
          <ScriptFileActions folder={folder} selected={[...selected]} onDeleted={() => setSelected(new Set())} />
        </span>
      </div>

      {creating && (
        <CreateScriptForm folder={folder} onCancel={() => setCreating(false)} onCreated={(p) => nav(`/scripts/edit?path=${encodeURIComponent(p)}`)} />
      )}

      {error ? (
        <Alert tone="critical">{error.message}</Alert>
      ) : isPending ? (
        <Empty>{tx('common.loading')}</Empty>
      ) : !entries.length ? (
        <Empty>{tx('scriptBrowser.clickNewScriptAtThe', { message: folder ? tx('scriptBrowser.thisFolderIsEmpty') : tx('scriptBrowser.noScriptsYet') })}</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>
                  <span className="sr-only">{tx('common.select')}</span>
                </th>
                <th>{tx('common.name')}</th>
                <th>{tx('scriptBrowser.lastCommit')}</th>
                <th className="num">{tx('common.revision')}</th>
                <th className="num">{tx('scriptBrowser.size')}</th>
                <th>{tx('scriptBrowser.modified')}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => {
                const name = e.path.slice(prefix.length)
                return (
                  <tr key={e.path}>
                    <td>
                      <input type="checkbox" aria-label={tx('common.selectName', { name })} checked={selected.has(e.path)} onChange={() => toggle(e.path)} />
                    </td>
                    <td>
                      {e.kind === 'dir' ? (
                        <a href="#" onClick={(ev) => (ev.preventDefault(), go(e.path))}>
                          📁 {name}/
                        </a>
                      ) : (
                        <Link data-ui={`script:${e.path}`} to={`/scripts/edit?path=${encodeURIComponent(e.path)}`}>{name}</Link>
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
                      <td colSpan={4} className="card__sub">{tx('scriptBrowser.folderFiles', { n: childCount(e.path) })}</td>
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
