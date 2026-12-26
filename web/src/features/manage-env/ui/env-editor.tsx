import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, type GlobalVar } from '@/shared/api'
import { envKeys, useGlobalEnv } from '@/entities/env'
import { tr, tx } from '@/shared/i18n'
import { Alert, Button, Card, Empty, Term } from '@/shared/ui'

interface Row {
  name: string
  secret: boolean
  /** null = keep the saved secret as it is */
  value: string | null
  hint: string | null
}

const toRows = (vs: GlobalVar[]): Row[] => vs.map((v) => ({ name: v.name, secret: v.secret, value: v.secret ? null : (v.value ?? ''), hint: v.hint }))

/**
 * Values a script reads as env.NAME. Things that differ by environment, such as a server address, and things that must
 * not be in a script, such as tokens and passwords, go here. Secrets are stored encrypted on the controller, and the screen shows only their last two characters.
 */
export function EnvEditor() {
  const q = useGlobalEnv()
  const qc = useQueryClient()
  const [edited, setRows] = useState<Row[] | null>(null)
  const [saved, setSaved] = useState(false)
  // Until it is edited, show the server's value
  const rows = edited ?? (q.data ? toRows(q.data) : null)
  const save = useMutation({
    mutationFn: (rs: Row[]) => api.saveEnv(rs.filter((r) => r.name.trim()).map((r) => ({ name: r.name.trim(), secret: r.secret, value: r.value }))),
    onSuccess: (vs) => {
      qc.setQueryData(envKeys.all, vs)
      setRows(null)
      setSaved(true)
    },
  })
  const upd = (i: number, patch: Partial<Row>) => {
    setSaved(false)
    setRows(rows!.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  }
  const dirty = edited !== null && q.data !== undefined && JSON.stringify(rows) !== JSON.stringify(toRows(q.data))
  const badName = rows?.find((r) => r.name.trim() && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(r.name.trim()))

  return (
    <Card
      sub={<>{tr('manageEnv.readThemLikeEachTest', { term: <Term id="env-var">{tx('manageEnv.inScripts')}</Term>, code: <code>env.BASE_URL</code> })}</>}
    >
      {!rows ? (
        <Empty>{tx('common.loading')}</Empty>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {rows.length === 0 && <p className="card__sub" style={{ margin: 0 }}>{tx('manageEnv.noneYetStartWithThe')}</p>}
          {rows.map((r, i) => (
            <div key={i} className="env-row">
              <input
                className="input mono"
                aria-label={tx('common.name')}
                placeholder="BASE_URL"
                value={r.name}
                aria-invalid={!!r.name.trim() && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(r.name.trim())}
                onChange={(e) => upd(i, { name: e.target.value })}
              />
              {r.secret && r.value === null ? (
                <div className="env-row__kept">
                  <span className="mono">•••••••• {r.hint}</span>
                  <Button size="sm" variant="ghost" onClick={() => upd(i, { value: '' })}>{tx('manageEnv.enterANewValue')}</Button>
                </div>
              ) : (
                <input
                  className="input mono"
                  aria-label={tx('common.valueOf', { name: r.name || tx('common.variable') })}
                  type={r.secret ? 'password' : 'text'}
                  autoComplete="off"
                  placeholder={r.secret ? tx('manageEnv.secretCantBeViewedAgain') : 'http://api.example.com'}
                  value={r.value ?? ''}
                  onChange={(e) => upd(i, { value: e.target.value })}
                />
              )}
              <label className="checkbox" title={tx('manageEnv.valuesToHideLikeTokens')}>{tr('manageEnv.inputSecret', { input: <input type="checkbox" checked={r.secret} onChange={(e) => upd(i, { secret: e.target.checked, value: e.target.checked ? (r.value ?? '') : (r.value ?? '') })} /> })}</label>
              <Button variant="ghost" aria-label={tx('manageEnv.deleteName', { name: r.name || tx('common.variable') })} onClick={() => (setSaved(false), setRows(rows.filter((_, j) => j !== i)))}>
                ✕
              </Button>
            </div>
          ))}
          <div className="toolbar">
            <Button size="sm" onClick={() => (setSaved(false), setRows([...rows, { name: '', secret: false, value: '', hint: null }]))}>{tx('manageEnv.addVariable')}</Button>
            <span style={{ marginLeft: 'auto' }} className="toolbar">
              {saved && !dirty && <span className="card__sub" role="status">{tx('manageEnv.saved')}</span>}
              <Button variant="primary" disabled={!dirty || !!badName || save.isPending} onClick={() => save.mutate(rows)}>
                {save.isPending ? tx('common.saving') : tx('common.save')}
              </Button>
            </span>
          </div>
          {badName && <Alert tone="critical">{tx('manageEnv.cantBeUsedAsA', { name: badName.name })}</Alert>}
          {save.error && <Alert tone="critical">{save.error.message}</Alert>}
          <p className="field__hint" style={{ margin: 0 }}>{tx('manageEnv.secretsAreStoredEncryptedOn')}</p>
        </div>
      )}
    </Card>
  )
}
