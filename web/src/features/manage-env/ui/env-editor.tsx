import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, type GlobalVar } from '@/shared/api'
import { envKeys, useGlobalEnv } from '@/entities/env'
import { Alert, Button, Card, Empty, Term } from '@/shared/ui'

interface Row {
  name: string
  secret: boolean
  /** null = 저장된 비밀값을 그대로 둠 */
  value: string | null
  hint: string | null
}

const toRows = (vs: GlobalVar[]): Row[] => vs.map((v) => ({ name: v.name, secret: v.secret, value: v.secret ? null : (v.value ?? ''), hint: v.hint }))

/**
 * 스크립트가 env.NAME 으로 읽는 값. 서버 주소처럼 환경마다 바뀌는 값과, 토큰·비밀번호처럼
 * 스크립트에 적으면 안 되는 값을 여기에 둡니다. 비밀값은 컨트롤러에 암호화해 두고 화면에는 끝 두 글자만 보입니다.
 */
export function EnvEditor() {
  const q = useGlobalEnv()
  const qc = useQueryClient()
  const [edited, setRows] = useState<Row[] | null>(null)
  const [saved, setSaved] = useState(false)
  // 고치기 전에는 서버 값을 그대로 보여줌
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
      title={<><Term id="env-var">환경 변수</Term>와 비밀값</>}
      sub={<>스크립트에서 <code>env.BASE_URL</code> 처럼 읽습니다. 테스트마다 덮어쓸 수 있습니다.</>}
    >
      {!rows ? (
        <Empty>불러오는 중…</Empty>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {rows.length === 0 && <p className="card__sub" style={{ margin: 0 }}>아직 없습니다. 대상 서버 주소(BASE_URL)부터 넣어 보세요.</p>}
          {rows.map((r, i) => (
            <div key={i} className="env-row">
              <input
                className="input mono"
                aria-label="이름"
                placeholder="BASE_URL"
                value={r.name}
                aria-invalid={!!r.name.trim() && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(r.name.trim())}
                onChange={(e) => upd(i, { name: e.target.value })}
              />
              {r.secret && r.value === null ? (
                <div className="env-row__kept">
                  <span className="mono">•••••••• {r.hint}</span>
                  <Button size="sm" variant="ghost" onClick={() => upd(i, { value: '' })}>
                    새 값 입력
                  </Button>
                </div>
              ) : (
                <input
                  className="input mono"
                  aria-label={`${r.name || '변수'} 값`}
                  type={r.secret ? 'password' : 'text'}
                  autoComplete="off"
                  placeholder={r.secret ? '비밀값 (저장하면 다시 볼 수 없음)' : 'http://api.example.com'}
                  value={r.value ?? ''}
                  onChange={(e) => upd(i, { value: e.target.value })}
                />
              )}
              <label className="checkbox" title="토큰·비밀번호처럼 숨겨야 하는 값. 리포트와 에러 메시지에서도 가려집니다.">
                <input type="checkbox" checked={r.secret} onChange={(e) => upd(i, { secret: e.target.checked, value: e.target.checked ? (r.value ?? '') : (r.value ?? '') })} />
                비밀값
              </label>
              <Button variant="ghost" aria-label={`${r.name || '변수'} 삭제`} onClick={() => (setSaved(false), setRows(rows.filter((_, j) => j !== i)))}>
                ✕
              </Button>
            </div>
          ))}
          <div className="toolbar">
            <Button size="sm" onClick={() => (setSaved(false), setRows([...rows, { name: '', secret: false, value: '', hint: null }]))}>
              + 변수 추가
            </Button>
            <span style={{ marginLeft: 'auto' }} className="toolbar">
              {saved && !dirty && <span className="card__sub" role="status">저장했습니다</span>}
              <Button variant="primary" disabled={!dirty || !!badName || save.isPending} onClick={() => save.mutate(rows)}>
                {save.isPending ? '저장하는 중…' : '저장'}
              </Button>
            </span>
          </div>
          {badName && <Alert tone="critical">이름 "{badName.name}" 은 쓸 수 없습니다. 영문자·숫자·밑줄만, 숫자로 시작하지 않게.</Alert>}
          {save.error && <Alert tone="critical">{save.error.message}</Alert>}
          <p className="field__hint" style={{ margin: 0 }}>
            비밀값은 컨트롤러에 암호화해 저장하고, 테스트를 시작할 때만 에이전트로 보냅니다. 실패한 요청 샘플과 스크립트 에러에서는 값이 •••• 로 가려집니다.
          </p>
        </div>
      )}
    </Card>
  )
}
