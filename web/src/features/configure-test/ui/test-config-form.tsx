import { Link } from 'react-router'
import type { EnvVar, Slo, TargetHost, TestConfig } from '@/shared/api'
import { resourcesOf, useScriptFile, useScriptRevisions, useScripts } from '@/entities/script'
import { useAgents } from '@/entities/agent'
import { useGlobalEnv } from '@/entities/env'
import { Button, Card, Checkbox, Field, Labeled, Term } from '@/shared/ui'
import { fmtBytes, fmtDateTime, fmtInt } from '@/shared/lib'
import { dataFileRefs, envRefs } from '../model/script-inputs'

const SAMPLING = [1, 2, 3, 4, 5, 10, 30, 60]

type Errors = Partial<Record<string, string>>

/**
 * nGrinder 의 Test Configuration 과 같은 항목. 순서대로 답하면 되도록
 * 무엇을(스크립트·대상) → 얼마나(규모·시간·램프업) → 목표 → 고급 옵션.
 */
export function TestConfigForm({
  value: c,
  onChange,
  errors = {},
}: {
  value: TestConfig
  onChange(c: TestConfig): void
  errors?: Errors
}) {
  const set = <K extends keyof TestConfig>(k: K, v: TestConfig[K]) => onChange({ ...c, [k]: v })
  const setRamp = (patch: Partial<TestConfig['ramp_up']>) => set('ramp_up', { ...c.ramp_up, ...patch })
  const int = (s: string) => (s === '' ? 0 : Math.floor(Number(s)))

  const agents = useAgents(5000)
  const regions = [...new Set((agents.data ?? []).map((a) => a.region))].sort()
  const usable = (agents.data ?? []).filter((a) => a.approved && a.state !== 'offline' && (!c.region || a.region === c.region))
  const free = usable.filter((a) => a.state === 'ready').length
  const hasAdvancedError = ['sampling', 'ignore', 'timeout', 'graceful'].some((k) => errors[k])

  const slo = c.slo ?? { max_error_rate_pct: null, max_p95_ms: null, min_tps: null }
  const rate = c.load_model === 'rate'
  /** 도착률 모델: 램프업은 "목표 초당 반복까지 올리는 시간" 하나. 엔진의 단계 램프업 한 단계로 표현 */
  const setModel = (m: 'vusers' | 'rate') =>
    onChange({
      ...c,
      load_model: m,
      rate: m === 'rate' ? (c.rate ?? Math.max(1, c.agents * c.vusers_per_agent)) : c.rate,
      threshold: m === 'rate' ? 'duration' : c.threshold,
      ramp_up: m === 'rate' ? { ...c.ramp_up, initial: 0, step: Math.max(1, c.vusers_per_agent), initial_sleep: '0s' } : c.ramp_up,
    })
  const setVusers = (v: number) =>
    onChange({ ...c, vusers_per_agent: v, ramp_up: rate ? { ...c.ramp_up, step: Math.max(1, v) } : c.ramp_up })
  const setSlo = (patch: Partial<Slo>) => set('slo', { ...slo, ...patch })
  const num = (s: string) => (s.trim() === '' ? null : Number(s))

  return (
    <div className="config-form">
      <Card title="1. 무엇을 테스트할까요">
        <div style={{ display: 'grid', gap: 14 }}>
          <ScriptPicker c={c} onChange={onChange} error={errors.script} />
          <TargetHosts hosts={c.target_hosts} onChange={(h) => set('target_hosts', h)} error={errors.hosts} />
          <ScriptInputs c={c} onEnv={(env) => set('env', env)} error={errors.env} />
        </div>
      </Card>

      <Card title="2. 얼마나 많이, 얼마나 오래">
        <div style={{ display: 'grid', gap: 14 }}>
          <fieldset className="fieldset">
            <legend className="field__label"><Term id="load-model">부하를 정하는 방법</Term></legend>
            <div className="model-pick">
              <label className={`model-pick__opt${!rate ? ' is-on' : ''}`}>
                <input type="radio" name="load-model" checked={!rate} onChange={() => setModel('vusers')} />
                <span>
                  <strong>동시 사용자 수</strong>
                  <span>vuser N명이 쉬지 않고 반복. "사용자 1,000명이 동시에 쓰면?"</span>
                </span>
              </label>
              <label className={`model-pick__opt${rate ? ' is-on' : ''}`}>
                <input type="radio" name="load-model" checked={rate} onChange={() => setModel('rate')} />
                <span>
                  <strong>초당 요청 수</strong>
                  <span>서버가 느려져도 1초에 N번씩 시작. "초당 500건을 버티나?"</span>
                </span>
              </label>
            </div>
          </fieldset>
          <div className="form-grid">
          {rate && (
              <Field
                label={<>초당 시작할 <Term id="arrival-rate">반복</Term> (합계)</>}
                type="number"
                min={1}
                suffix="회/초"
                value={c.rate ?? ''}
                onChange={(e) => set('rate', e.target.value === '' ? null : Number(e.target.value))}
                error={errors.rate}
                hint={`run() 한 번 = 반복 하나. 에이전트마다 초당 ${fmtInt((c.rate ?? 0) / Math.max(1, c.agents))}번`}
              />
            )}
            <Field
              label={<Term id="agent">에이전트</Term>}
              type="number"
              min={1}
              value={c.agents}
              onChange={(e) => set('agents', int(e.target.value))}
              error={errors.agents}
              suffix="대"
              hint={agents.data ? `지금 쓸 수 있는 에이전트 ${free}대` : undefined}
            />
            <Field
              label={rate ? <>에이전트당 최대 <Term id="vuser">vuser</Term></> : <>에이전트당 <Term id="vuser">vuser</Term></>}
              type="number"
              min={1}
              value={c.vusers_per_agent}
              onChange={(e) => setVusers(int(e.target.value))}
              error={errors.vusers}
              suffix="명"
              hint={rate ? `반복을 돌릴 일꾼 수. 전체 ${fmtInt(c.agents * c.vusers_per_agent)}명` : `전체 ${fmtInt(c.agents * c.vusers_per_agent)}명`}
            />
            {regions.length > 1 && (
              <Labeled label={<Term id="region">리전</Term>} hint="이 리전의 에이전트만 씀">
                <select className="input" value={c.region ?? ''} onChange={(e) => set('region', e.target.value || null)}>
                  <option value="">전체</option>
                  {regions.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </Labeled>
            )}
          </div>

          <fieldset className="fieldset">
            <legend className="field__label"><Term id="threshold">종료 조건</Term></legend>
            <div className="form-grid">
              <div style={{ display: 'grid', gap: 6 }}>
                {rate ? (
                  <span className="field__hint" style={{ margin: 0 }}>정해진 시간 동안 (초당 반복 모델은 시간으로만 끝납니다)</span>
                ) : (
                  <label className="checkbox">
                    <input type="radio" name="threshold" checked={c.threshold === 'duration'} onChange={() => set('threshold', 'duration')} />
                    시간
                  </label>
                )}
                <input
                  className="input"
                  value={c.duration}
                  disabled={c.threshold !== 'duration'}
                  aria-label="테스트 시간"
                  aria-invalid={!!errors.duration}
                  onChange={(e) => set('duration', e.target.value)}
                  placeholder="예: 10m, 1h30m"
                />
                {errors.duration && <span className="field__error">{errors.duration}</span>}
              </div>
              {!rate && <div style={{ display: 'grid', gap: 6 }}>
                <label className="checkbox">
                  <input type="radio" name="threshold" checked={c.threshold === 'iterations'} onChange={() => set('threshold', 'iterations')} />
                  vuser당 반복 횟수
                </label>
                <input
                  className="input"
                  type="number"
                  min={1}
                  value={c.iterations ?? ''}
                  disabled={c.threshold !== 'iterations'}
                  aria-label="반복 횟수"
                  aria-invalid={!!errors.iterations}
                  onChange={(e) => set('iterations', e.target.value === '' ? null : int(e.target.value))}
                />
                {errors.iterations && <span className="field__error">{errors.iterations}</span>}
              </div>}
            </div>
          </fieldset>

          {rate ? (
            <div className="ramp">
              <Checkbox
                label={<><Term id="ramp-up">램프업</Term>: 초당 반복 수를 0부터 천천히 올리기</>}
                checked={c.ramp_up.enabled}
                onChange={(v) => setRamp({ enabled: v, initial: 0, step: Math.max(1, c.vusers_per_agent), initial_sleep: '0s' })}
              />
              {c.ramp_up.enabled ? (
                <Field
                  label="목표까지 올리는 시간"
                  value={c.ramp_up.interval}
                  onChange={(e) => setRamp({ interval: e.target.value })}
                  error={errors.rampInterval}
                  hint={`${c.ramp_up.interval} 동안 초당 0번에서 ${fmtInt(c.rate ?? 0)}번까지 고르게 올립니다`}
                />
              ) : (
                <p className="field__hint" style={{ margin: 0 }}>끄면 시작하자마자 초당 {fmtInt(c.rate ?? 0)}번으로 보냅니다.</p>
              )}
            </div>
          ) : (
          <div className="ramp">
            <Checkbox
              label={<><Term id="ramp-up">램프업</Term> 사용 (vuser 를 계단처럼 늘리기)</>}
              checked={c.ramp_up.enabled}
              onChange={(v) => setRamp({ enabled: v })}
            />
            {c.ramp_up.enabled ? (
              <div className="form-grid">
                <Field
                  label="처음 vuser (에이전트당)"
                  type="number"
                  min={0}
                  value={c.ramp_up.initial}
                  onChange={(e) => setRamp({ initial: int(e.target.value) })}
                  error={errors.rampInitial}
                />
                <Field
                  label="단계마다 늘릴 vuser"
                  type="number"
                  min={1}
                  value={c.ramp_up.step}
                  onChange={(e) => setRamp({ step: int(e.target.value) })}
                  error={errors.rampStep}
                />
                <Field label="단계 간격" value={c.ramp_up.interval} onChange={(e) => setRamp({ interval: e.target.value })} error={errors.rampInterval} />
                <Field label="첫 대기 시간" value={c.ramp_up.initial_sleep} onChange={(e) => setRamp({ initial_sleep: e.target.value })} error={errors.rampSleep} />
              </div>
            ) : (
              <p className="field__hint" style={{ margin: 0 }}>
                끄면 시작하자마자 vuser {fmtInt(c.agents * c.vusers_per_agent)}명이 한꺼번에 요청을 보냅니다.
              </p>
            )}
          </div>
          )}
        </div>
      </Card>

      <Card title={<>3. <Term id="slo">목표</Term> (통과 기준)</>} sub="리포트 맨 위에서 이 기준으로 통과·실패를 판정합니다. 비워 두면 판정하지 않습니다.">
        <div className="form-grid">
          <Field
            label={<><Term id="error-rate">에러율</Term> 최대</>}
            type="number"
            min={0}
            step="0.1"
            suffix="%"
            value={slo.max_error_rate_pct ?? ''}
            onChange={(e) => setSlo({ max_error_rate_pct: num(e.target.value) })}
            error={errors.sloErr}
          />
          <Field
            label={<><Term id="p95">p95</Term> 응답 시간 최대</>}
            type="number"
            min={0}
            suffix="ms"
            value={slo.max_p95_ms ?? ''}
            onChange={(e) => setSlo({ max_p95_ms: num(e.target.value) })}
            error={errors.sloP95}
            placeholder="예: 300"
          />
          <Field
            label={<>평균 <Term id="tps">TPS</Term> 최소</>}
            type="number"
            min={0}
            value={slo.min_tps ?? ''}
            onChange={(e) => setSlo({ min_tps: num(e.target.value) })}
            error={errors.sloTps}
            placeholder="예: 1000"
          />
        </div>
        <div className="auto-stop">
          <Checkbox
            label={<>목표를 넘으면 자동으로 중지 <span className="field__hint">(에러율·p95 기준 · <Term id="auto-stop">자동 중지란?</Term>)</span></>}
            checked={!!slo.abort_on_breach}
            onChange={(v) => setSlo({ abort_on_breach: v, abort_window_secs: slo.abort_window_secs ?? 10 })}
          />
          {slo.abort_on_breach && (
            <>
              <div className="auto-stop__row">
                <span>최근</span>
                <input
                  className="input"
                  type="number"
                  min={3}
                  max={120}
                  aria-label="판단 구간(초)"
                  aria-invalid={!!errors.abortWindow}
                  value={slo.abort_window_secs ?? 10}
                  onChange={(e) => setSlo({ abort_window_secs: int(e.target.value) })}
                />
                <span>초 동안 목표를 넘으면 멈춥니다.</span>
              </div>
              {errors.abortWindow && <span className="field__error">{errors.abortWindow}</span>}
              {slo.max_error_rate_pct == null && slo.max_p95_ms == null && (
                <span className="field__error">에러율이나 p95 목표를 하나 이상 넣어야 멈출 수 있습니다.</span>
              )}
            </>
          )}
        </div>
      </Card>

      <Card>
        <details className="advanced" open={hasAdvancedError || undefined}>
          <summary>고급 옵션 (샘플링, 타임아웃, TLS, param …)</summary>
            <div className="form-grid">
              <Labeled label={<Term id="sampling-interval">샘플링 간격</Term>} hint="통계·모니터링 수집 주기" error={errors.sampling}>
                <select className="input" value={c.sampling_interval} onChange={(e) => set('sampling_interval', Number(e.target.value))}>
                  {SAMPLING.map((s) => (
                    <option key={s} value={s}>
                      {s}초
                    </option>
                  ))}
                </select>
              </Labeled>
              <Field
                label={<Term id="ignore-samples">무시할 샘플 수</Term>}
                type="number"
                min={0}
                value={c.ignore_samples}
                onChange={(e) => set('ignore_samples', int(e.target.value))}
                hint="워밍업 구간을 통계에서 뺌"
                error={errors.ignore}
              />
              <Field label={<Term id="timeout">요청 타임아웃</Term>} value={c.timeout} onChange={(e) => set('timeout', e.target.value)} error={errors.timeout} />
              <Field
                label={<Term id="graceful-stop">graceful stop</Term>}
                value={c.graceful_stop}
                onChange={(e) => set('graceful_stop', e.target.value)}
                hint="끝날 때 진행 중 요청을 기다리는 시간"
                error={errors.graceful}
              />
            </div>
            <div style={{ display: 'grid', gap: 10, marginTop: 14 }}>
              <Checkbox
                label={<Term id="safe-distribution">에이전트를 한 대씩 순서대로 시작 (safe distribution)</Term>}
                checked={c.safe_distribution}
                onChange={(v) => set('safe_distribution', v)}
              />
              <Checkbox
                label={<Term id="too-many-errors">에러가 많아도 테스트를 멈추지 않음</Term>}
                checked={c.ignore_too_many_errors}
                onChange={(v) => set('ignore_too_many_errors', v)}
              />
              <Checkbox label={<Term id="insecure">TLS 인증서 검증 생략 (자체 서명 인증서)</Term>} checked={c.insecure} onChange={(v) => set('insecure', v)} />
              <Field
                label={<Term id="param">param</Term>}
                value={c.param}
                onChange={(e) => set('param', e.target.value)}
                hint="스크립트에서 param 전역 변수로 읽는 문자열"
              />
            </div>
                  </details>
      </Card>
    </div>
  )
}

function ScriptPicker({ c, onChange, error }: { c: TestConfig; onChange(c: TestConfig): void; error?: string }) {
  const scripts = useScripts()
  const revs = useScriptRevisions(c.script_path || null)
  const files = (scripts.data ?? []).filter((s) => s.kind === 'file' && s.path.endsWith('.lua'))
  const resources = resourcesOf(scripts.data ?? [], c.script_path)
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div className="form-grid" style={{ gridTemplateColumns: '2fr 1fr' }}>
        <Labeled label={<Term id="script">스크립트</Term>} error={error}>
          <select
            className="input"
            value={c.script_path}
            aria-invalid={!!error}
            onChange={(e) => onChange({ ...c, script_path: e.target.value, script_revision: null })}
          >
            <option value="">스크립트 선택…</option>
            {files.map((f) => (
              <option key={f.path} value={f.path}>
                {f.path}
              </option>
            ))}
          </select>
        </Labeled>
        <Labeled label={<Term id="revision">리비전</Term>}>
          <select
            className="input"
            value={c.script_revision ?? ''}
            disabled={!c.script_path}
            onChange={(e) => onChange({ ...c, script_revision: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">최신</option>
            {(revs.data ?? []).map((r) => (
              <option key={r.revision} value={r.revision}>
                r{r.revision} · {fmtDateTime(r.at_unix_ms)} · {r.message}
              </option>
            ))}
          </select>
        </Labeled>
      </div>
      {c.script_path && (
        <div className="toolbar" style={{ fontSize: 12 }}>
          <Link to={`/scripts/edit?path=${encodeURIComponent(c.script_path)}`}>스크립트 열기</Link>
          <span className="field__hint"><Term id="resource">리소스</Term>:</span>
          {resources.length ? resources.map((r) => <span key={r} className="chip">{r}</span>) : <span className="field__hint">없음</span>}
        </div>
      )}
    </div>
  )
}

function TargetHosts({ hosts, onChange, error }: { hosts: TargetHost[]; onChange(h: TargetHost[]): void; error?: string }) {
  const upd = (i: number, patch: Partial<TargetHost>) => onChange(hosts.map((h, j) => (i === j ? { ...h, ...patch } : h)))
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <span className="field__label"><Term id="target-host">대상 호스트</Term></span>
      <span className="field__hint">테스트 중 이 서버들의 CPU·메모리·네트워크를 함께 기록합니다. IP 를 적으면 hosts 파일처럼 도메인을 그 IP 로 고정합니다.</span>
      {hosts.map((h, i) => (
        <div key={i} style={{ display: 'flex', gap: 6 }}>
          <input className="input" style={{ flex: 2 }} placeholder="도메인 (예: api.example.com)" value={h.domain} aria-label="도메인" onChange={(e) => upd(i, { domain: e.target.value })} />
          <input className="input" style={{ flex: 1 }} placeholder="IP (선택)" value={h.ip ?? ''} aria-label="IP" onChange={(e) => upd(i, { ip: e.target.value || null })} />
          <Button variant="ghost" aria-label="삭제" onClick={() => onChange(hosts.filter((_, j) => j !== i))}>
            ✕
          </Button>
        </div>
      ))}
      {error && <span className="field__error">{error}</span>}
      <div>
        <Button size="sm" onClick={() => onChange([...hosts, { domain: '', ip: null }])}>
          + 호스트 추가
        </Button>
      </div>
    </div>
  )
}

/**
 * 스크립트가 읽는 데이터 파일과 env 값. 데이터 파일은 스크립트와 같은 폴더에서 찾고,
 * env 는 설정의 전역 값을 보여주고 이 테스트에서만 덮어쓸 수 있게 합니다.
 */
function ScriptInputs({ c, onEnv, error }: { c: TestConfig; onEnv(e: EnvVar[]): void; error?: string }) {
  const file = useScriptFile(c.script_path || null, c.script_revision ?? undefined)
  const scripts = useScripts()
  const globals = useGlobalEnv()
  const content = file.data?.content ?? ''
  const files = dataFileRefs(c.script_path, content, scripts.data ?? [])
  const used = envRefs(content)
  const env = c.env ?? []
  const globalNames = new Set((globals.data ?? []).map((g) => g.name))
  const missing = used.filter((n) => !globalNames.has(n) && !env.some((e) => e.name === n))
  const upd = (i: number, patch: Partial<EnvVar>) => onEnv(env.map((e, j) => (i === j ? { ...e, ...patch } : e)))
  if (!c.script_path) return null
  return (
    <div className="script-inputs">
      {files.length > 0 && (
        <div style={{ display: 'grid', gap: 4 }}>
          <span className="field__label"><Term id="data-file">데이터 파일</Term></span>
          <ul className="script-inputs__files">
            {files.map((f) => (
              <li key={f.name} className={f.found ? undefined : 'is-missing'}>
                <code>{f.name}</code>
                {f.found ? (
                  <span className="card__sub">{f.path} · {fmtBytes(f.size)} · 저장할 때의 리비전으로 고정</span>
                ) : (
                  <span>
                    없음. <Link to={`/scripts?folder=${encodeURIComponent(f.path.split('/').slice(0, -1).join('/'))}`}>스크립트 화면</Link>에서 {f.path} 로 올리세요
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div style={{ display: 'grid', gap: 6 }}>
        <span className="field__label"><Term id="env-var">스크립트 변수 (env)</Term></span>
        {(globals.data?.length ?? 0) > 0 && (
          <div className="toolbar" style={{ fontSize: 12 }}>
            <span className="field__hint">전역:</span>
            {globals.data!.map((g) => (
              <span key={g.name} className="chip" title={g.secret ? '비밀값' : (g.value ?? '')}>
                {g.secret ? '🔒 ' : ''}{g.name}
              </span>
            ))}
            <Link to="/settings#env">설정에서 관리</Link>
          </div>
        )}
        {env.map((e, i) => (
          <div key={i} style={{ display: 'flex', gap: 6 }}>
            <input className="input mono" style={{ flex: 1 }} placeholder="BASE_URL" aria-label="변수 이름" value={e.name} onChange={(ev) => upd(i, { name: ev.target.value })} aria-invalid={!!error && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(e.name)} />
            <input className="input mono" style={{ flex: 2 }} placeholder="이 테스트에서 쓸 값" aria-label={`${e.name || '변수'} 값`} value={e.value} onChange={(ev) => upd(i, { value: ev.target.value })} />
            <Button variant="ghost" aria-label="삭제" onClick={() => onEnv(env.filter((_, j) => j !== i))}>
              ✕
            </Button>
          </div>
        ))}
        {error && <span className="field__error">{error}</span>}
        {missing.length > 0 && (
          <span className="field__hint">
            스크립트가 읽지만 값이 없는 변수: {missing.map((m) => <code key={m}>{m} </code>)}(없으면 nil 입니다)
          </span>
        )}
        <div className="toolbar">
          <Button size="sm" onClick={() => onEnv([...env, { name: missing[0] ?? '', value: '' }])}>
            + 이 테스트에서만 쓸 값
          </Button>
          <span className="field__hint">같은 이름의 전역 값을 덮어씁니다. 비밀값은 설정에서 넣으세요.</span>
        </div>
      </div>
    </div>
  )
}
