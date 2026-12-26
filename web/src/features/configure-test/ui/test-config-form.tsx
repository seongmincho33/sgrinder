import { Link } from 'react-router'
import { PRACTICE_ENV, type EnvVar, type Slo, type TargetHost, type TestConfig } from '@/shared/api'
import { resourcesOf, useScriptFile, useScriptRevisions, useScripts } from '@/entities/script'
import { useAgents } from '@/entities/agent'
import { useGlobalEnv } from '@/entities/env'
import { tr, tx } from '@/shared/i18n'
import { Button, Card, Checkbox, Field, Labeled, Term } from '@/shared/ui'
import { fmtBytes, fmtDateTime, fmtInt } from '@/shared/lib'
import { dataFileRefs, envRefs } from '../model/script-inputs'

const SAMPLING = [1, 2, 3, 4, 5, 10, 30, 60]

type Errors = Partial<Record<string, string>>

/**
 * The same items as nGrinder's Test Configuration, in an order that can be answered from top to bottom:
 * what (script, target) → how much (size, time, ramp-up) → goals → advanced options.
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
  /** Arrival-rate model: ramp-up is a single "time to reach the target iterations per second". Expressed as one step of the engine's stepped ramp-up */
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
      <Card title={tx('configureTest.whatToTest')}>
        <div style={{ display: 'grid', gap: 14 }}>
          <ScriptPicker c={c} onChange={onChange} error={errors.script} />
          <TargetHosts hosts={c.target_hosts} onChange={(h) => set('target_hosts', h)} error={errors.hosts} />
          <ScriptInputs c={c} onEnv={(env) => set('env', env)} error={errors.env} />
        </div>
      </Card>

      <Card title={tx('configureTest.howMuchAndForHow')}>
        <div style={{ display: 'grid', gap: 14 }}>
          <fieldset className="fieldset">
            <legend className="field__label"><Term id="load-model">{tx('configureTest.howToSetTheLoad')}</Term></legend>
            <div className="model-pick">
              <label className={`model-pick__opt${!rate ? ' is-on' : ''}`}>
                <input type="radio" data-ui="load-model-vusers" name="load-model" checked={!rate} onChange={() => setModel('vusers')} />
                <span>
                  <strong>{tx('configureTest.concurrentUsers')}</strong>
                  <span>{tx('configureTest.nVusersIterateWithoutPausing')}</span>
                </span>
              </label>
              <label className={`model-pick__opt${rate ? ' is-on' : ''}`}>
                <input type="radio" data-ui="load-model-rate" name="load-model" checked={rate} onChange={() => setModel('rate')} />
                <span>
                  <strong>{tx('configureTest.requestsPerSecond')}</strong>
                  <span>{tx('configureTest.startsNEverySecondEven')}</span>
                </span>
              </label>
            </div>
          </fieldset>
          <div className="form-grid">
          {rate && (
              <Field
                data-ui="load-rate"
              label={<>{tr('configureTest.toStartPerSecondTotal', { term: <Term id="arrival-rate">{tx('configureTest.iterations')}</Term> })}</>}
                type="number"
                min={1}
                suffix={tx('configureTest.perSecond')}
                value={c.rate ?? ''}
                onChange={(e) => set('rate', e.target.value === '' ? null : Number(e.target.value))}
                error={errors.rate}
                hint={tx('configureTest.oneRunOneIterationPer', { rate: fmtInt((c.rate ?? 0) / Math.max(1, c.agents)) })}
              />
            )}
            <Field
              data-ui="test-agents"
              label={<Term id="agent">{tx('common.agents')}</Term>}
              type="number"
              min={1}
              value={c.agents}
              onChange={(e) => set('agents', int(e.target.value))}
              error={errors.agents}
              suffix={tx('configureTest.agents')}
              hint={agents.data ? tx('configureTest.agentsAvailableNow', { n: free }) : undefined}
            />
            <Field
              data-ui="test-vusers"
              label={rate ? <>{tr('configureTest.maximumPerAgent', { term: <Term id="vuser">{tx('common.vusers')}</Term> })}</> : <>{tr('configureTest.perAgent', { term: <Term id="vuser">{tx('common.vusers')}</Term> })}</>}
              type="number"
              min={1}
              value={c.vusers_per_agent}
              onChange={(e) => setVusers(int(e.target.value))}
              error={errors.vusers}
              suffix={tx('configureTest.vusers')}
              hint={rate ? tx('configureTest.workersThatRunTheIterations', { n: fmtInt(c.agents * c.vusers_per_agent) }) : tx('configureTest.inTotal', { n: fmtInt(c.agents * c.vusers_per_agent) })}
            />
            {regions.length > 1 && (
              <Labeled label={<Term id="region">{tx('common.region')}</Term>} hint={tx('configureTest.useOnlyAgentsInThis')}>
                <select className="input" data-ui="test-region" value={c.region ?? ''} onChange={(e) => set('region', e.target.value || null)}>
                  <option value="">{tx('common.all')}</option>
                  {regions.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </Labeled>
            )}
          </div>

          <fieldset className="fieldset">
            <legend className="field__label"><Term id="threshold">{tx('common.stopCondition')}</Term></legend>
            <div className="form-grid">
              <div style={{ display: 'grid', gap: 6 }}>
                {rate ? (
                  <span className="field__hint" style={{ margin: 0 }}>{tx('configureTest.forASetTimeThe')}</span>
                ) : (
                  <label className="checkbox">{tr('configureTest.inputTime', { input: <input type="radio" data-ui="stop-by-duration" name="threshold" checked={c.threshold === 'duration'} onChange={() => set('threshold', 'duration')} /> })}</label>
                )}
                <input
                  className="input"
                  data-ui="test-duration"
              value={c.duration}
                  disabled={c.threshold !== 'duration'}
                  aria-label={tx('common.testDuration')}
                  aria-invalid={!!errors.duration}
                  onChange={(e) => set('duration', e.target.value)}
                  placeholder={tx('configureTest.forExample10m1h30m')}
                />
                {errors.duration && <span className="field__error">{errors.duration}</span>}
              </div>
              {!rate && <div style={{ display: 'grid', gap: 6 }}>
                <label className="checkbox">{tr('configureTest.iterationsPerVuser', { input: <input type="radio" data-ui="stop-by-iterations" name="threshold" checked={c.threshold === 'iterations'} onChange={() => set('threshold', 'iterations')} /> })}</label>
                <input
                  className="input"
                  type="number"
                  min={1}
                  data-ui="test-iterations"
              value={c.iterations ?? ''}
                  disabled={c.threshold !== 'iterations'}
                  aria-label={tx('common.iterations')}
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
                data-ui="ramp-enabled"
              label={<>{tr('configureTest.raiseTheIterationRateGradually', { term: <Term id="ramp-up">{tx('common.rampUp')}</Term> })}</>}
                checked={c.ramp_up.enabled}
                onChange={(v) => setRamp({ enabled: v, initial: 0, step: Math.max(1, c.vusers_per_agent), initial_sleep: '0s' })}
              />
              {c.ramp_up.enabled ? (
                <Field
                  data-ui="ramp-time"
              label={tx('configureTest.timeToReachTheTarget')}
                  value={c.ramp_up.interval}
                  onChange={(e) => setRamp({ interval: e.target.value })}
                  error={errors.rampInterval}
                  hint={tx('configureTest.risesEvenlyFrom0To', { interval: c.ramp_up.interval, rate: fmtInt(c.rate ?? 0) })}
                />
              ) : (
                <p className="field__hint" style={{ margin: 0 }}>{tx('configureTest.ifOffTheTestStarts', { rate: fmtInt(c.rate ?? 0) })}</p>
              )}
            </div>
          ) : (
          <div className="ramp">
            <Checkbox
              data-ui="ramp-enabled"
              label={<>{tr('configureTest.useAddVusersInSteps', { term: <Term id="ramp-up">{tx('common.rampUp')}</Term> })}</>}
              checked={c.ramp_up.enabled}
              onChange={(v) => setRamp({ enabled: v })}
            />
            {c.ramp_up.enabled ? (
              <div className="form-grid">
                <Field
                  data-ui="ramp-initial"
              label={tx('configureTest.initialVusersPerAgent')}
                  type="number"
                  min={0}
                  value={c.ramp_up.initial}
                  onChange={(e) => setRamp({ initial: int(e.target.value) })}
                  error={errors.rampInitial}
                />
                <Field
                  data-ui="ramp-step"
              label={tx('configureTest.vusersToAddPerStep')}
                  type="number"
                  min={1}
                  value={c.ramp_up.step}
                  onChange={(e) => setRamp({ step: int(e.target.value) })}
                  error={errors.rampStep}
                />
                <Field data-ui="ramp-interval" label={tx('common.stepInterval')} value={c.ramp_up.interval} onChange={(e) => setRamp({ interval: e.target.value })} error={errors.rampInterval} />
                <Field data-ui="ramp-wait" label={tx('common.initialWait')} value={c.ramp_up.initial_sleep} onChange={(e) => setRamp({ initial_sleep: e.target.value })} error={errors.rampSleep} />
              </div>
            ) : (
              <p className="field__hint" style={{ margin: 0 }}>{tx('configureTest.ifOffAllVusersStart', { n: fmtInt(c.agents * c.vusers_per_agent) })}</p>
            )}
          </div>
          )}
        </div>
      </Card>

      <Card title={<>{tr('configureTest.termPassCriteria', { term: <Term id="slo">{tx('common.goals2')}</Term> })}</>} sub={tx('configureTest.theTopOfTheReport')}>
        <div className="form-grid">
          <Field
            data-ui="goal-error-rate"
              label={<>{tr('configureTest.maximumTerm', { term: <Term id="error-rate">{tx('configureTest.errorRate')}</Term> })}</>}
            type="number"
            min={0}
            step="0.1"
            suffix="%"
            value={slo.max_error_rate_pct ?? ''}
            onChange={(e) => setSlo({ max_error_rate_pct: num(e.target.value) })}
            error={errors.sloErr}
          />
          <Field
            data-ui="goal-p95"
              label={<>{tr('configureTest.maximumResponseTime', { term: <Term id="p95">p95</Term> })}</>}
            type="number"
            min={0}
            suffix="ms"
            value={slo.max_p95_ms ?? ''}
            onChange={(e) => setSlo({ max_p95_ms: num(e.target.value) })}
            error={errors.sloP95}
            placeholder={tx('configureTest.forExample300')}
          />
          <Field
            data-ui="goal-tps"
              label={<>{tr('configureTest.minimumAverage', { term: <Term id="tps">TPS</Term> })}</>}
            type="number"
            min={0}
            value={slo.min_tps ?? ''}
            onChange={(e) => setSlo({ min_tps: num(e.target.value) })}
            error={errors.sloTps}
            placeholder={tx('configureTest.forExample1000')}
          />
        </div>
        <div className="auto-stop">
          <Checkbox
            data-ui="auto-stop"
              label={<>{tr('configureTest.stopAutomaticallyWhenAGoal', { hint: <span className="field__hint">{tr('configureTest.basedOnErrorRateAnd', { term: <Term id="auto-stop">{tx('configureTest.whatIsAutoStop')}</Term> })}</span> })}</>}
            checked={!!slo.abort_on_breach}
            onChange={(v) => setSlo({ abort_on_breach: v, abort_window_secs: slo.abort_window_secs ?? 10 })}
          />
          {slo.abort_on_breach && (
            <>
              <div className="auto-stop__row">
                {tr('configureTest.autoStopWindow', {
                  input: (
                    <input
                      className="input"
                      type="number"
                      min={3}
                      max={120}
                      data-ui="auto-stop-window"
              aria-label={tx('configureTest.evaluationWindowSeconds')}
                      aria-invalid={!!errors.abortWindow}
                      value={slo.abort_window_secs ?? 10}
                      onChange={(e) => setSlo({ abort_window_secs: int(e.target.value) })}
                    />
                  ),
                })}
              </div>
              {errors.abortWindow && <span className="field__error">{errors.abortWindow}</span>}
              {slo.max_error_rate_pct == null && slo.max_p95_ms == null && (
                <span className="field__error">{tx('configureTest.setAnErrorRateOr')}</span>
              )}
            </>
          )}
        </div>
      </Card>

      <Card>
        <details className="advanced" open={hasAdvancedError || undefined}>
          <summary>{tx('configureTest.advancedOptionsSamplingTimeoutsTls')}</summary>
            <div className="form-grid">
              <Labeled label={<Term id="sampling-interval">{tx('common.samplingInterval')}</Term>} hint={tx('configureTest.howOftenStatsAndMonitoring')} error={errors.sampling}>
                <select className="input" data-ui="adv-sampling" value={c.sampling_interval} onChange={(e) => set('sampling_interval', Number(e.target.value))}>
                  {SAMPLING.map((s) => (
                    <option key={s} value={s}>{tx('common.nS', { n: s })}</option>
                  ))}
                </select>
              </Labeled>
              <Field
                data-ui="adv-ignore-samples"
              label={<Term id="ignore-samples">{tx('configureTest.samplesToIgnore')}</Term>}
                type="number"
                min={0}
                value={c.ignore_samples}
                onChange={(e) => set('ignore_samples', int(e.target.value))}
                hint={tx('configureTest.leavesTheWarmUpPeriod')}
                error={errors.ignore}
              />
              <Field data-ui="adv-timeout" label={<Term id="timeout">{tx('common.requestTimeout')}</Term>} value={c.timeout} onChange={(e) => set('timeout', e.target.value)} error={errors.timeout} />
              <Field
                data-ui="adv-graceful-stop"
              label={<Term id="graceful-stop">graceful stop</Term>}
                value={c.graceful_stop}
                onChange={(e) => set('graceful_stop', e.target.value)}
                hint={tx('configureTest.howLongToWaitFor')}
                error={errors.graceful}
              />
            </div>
            <div style={{ display: 'grid', gap: 10, marginTop: 14 }}>
              <Checkbox
                data-ui="adv-stagger-agents"
              label={<Term id="safe-distribution">{tx('configureTest.startAgentsOneAtA')}</Term>}
                checked={c.safe_distribution}
                onChange={(v) => set('safe_distribution', v)}
              />
              <Checkbox
                data-ui="adv-ignore-errors"
              label={<Term id="too-many-errors">{tx('configureTest.dontStopTheTestWhen')}</Term>}
                checked={c.ignore_too_many_errors}
                onChange={(v) => set('ignore_too_many_errors', v)}
              />
              <Checkbox data-ui="adv-insecure" label={<Term id="insecure">{tx('configureTest.skipTlsCertificateVerificationSelf')}</Term>} checked={c.insecure} onChange={(v) => set('insecure', v)} />
              <Field
                data-ui="adv-param"
              label={<Term id="param">param</Term>}
                value={c.param}
                onChange={(e) => set('param', e.target.value)}
                hint={tx('configureTest.aStringTheScriptReads')}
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
        <Labeled label={<Term id="script">{tx('common.script')}</Term>} error={error}>
          <select
            className="input"
            data-ui="test-script"
              value={c.script_path}
            aria-invalid={!!error}
            onChange={(e) => onChange({ ...c, script_path: e.target.value, script_revision: null })}
          >
            <option value="">{tx('configureTest.chooseAScript')}</option>
            {files.map((f) => (
              <option key={f.path} value={f.path}>
                {f.path}
              </option>
            ))}
          </select>
        </Labeled>
        <Labeled label={<Term id="revision">{tx('common.revision')}</Term>}>
          <select
            className="input"
            data-ui="test-revision"
              value={c.script_revision ?? ''}
            disabled={!c.script_path}
            onChange={(e) => onChange({ ...c, script_revision: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">{tx('configureTest.latest')}</option>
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
          <Link to={`/scripts/edit?path=${encodeURIComponent(c.script_path)}`}>{tx('common.openScript')}</Link>
          <span className="field__hint"><Term id="resource">{tx('configureTest.resources')}</Term>:</span>
          {resources.length ? resources.map((r) => <span key={r} className="chip">{r}</span>) : <span className="field__hint">{tx('common.none')}</span>}
        </div>
      )}
    </div>
  )
}

function TargetHosts({ hosts, onChange, error }: { hosts: TargetHost[]; onChange(h: TargetHost[]): void; error?: string }) {
  const upd = (i: number, patch: Partial<TargetHost>) => onChange(hosts.map((h, j) => (i === j ? { ...h, ...patch } : h)))
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <span className="field__label"><Term id="target-host">{tx('common.targetHosts')}</Term></span>
      <span className="field__hint">{tx('configureTest.sendsRequestsForADomain')}</span>
      {hosts.map((h, i) => (
        <div key={i} style={{ display: 'flex', gap: 6 }}>
          <input className="input" style={{ flex: 2 }} placeholder={tx('configureTest.domainForExampleApiExample')} value={h.domain} data-ui={`target-host-${i + 1}`} aria-label={tx('configureTest.domain')} onChange={(e) => upd(i, { domain: e.target.value })} />
          <input className="input" style={{ flex: 1 }} placeholder={tx('configureTest.ipAddress')} value={h.ip ?? ''} data-ui={`target-host-ip-${i + 1}`} aria-label="IP" onChange={(e) => upd(i, { ip: e.target.value || null })} />
          <Button variant="ghost" aria-label={tx('common.delete')} onClick={() => onChange(hosts.filter((_, j) => j !== i))}>
            ✕
          </Button>
        </div>
      ))}
      {error && <span className="field__error">{error}</span>}
      <div>
        <Button size="sm" data-ui="target-host-add" data-ui-press onClick={() => onChange([...hosts, { domain: '', ip: null }])}>{tx('configureTest.addHost')}</Button>
      </div>
    </div>
  )
}

/**
 * Data files and env values the script reads. Data files are looked up in the script's folder,
 * and env shows the global values from the settings, which can be overridden for this test only.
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
  const missing = used.filter((n) => n !== PRACTICE_ENV && !globalNames.has(n) && !env.some((e) => e.name === n))
  const upd = (i: number, patch: Partial<EnvVar>) => onEnv(env.map((e, j) => (i === j ? { ...e, ...patch } : e)))
  if (!c.script_path) return null
  return (
    <div className="script-inputs">
      {files.length > 0 && (
        <div style={{ display: 'grid', gap: 4 }}>
          <span className="field__label"><Term id="data-file">{tx('configureTest.dataFiles')}</Term></span>
          <ul className="script-inputs__files">
            {files.map((f) => (
              <li key={f.name} className={f.found ? undefined : 'is-missing'}>
                <code>{f.name}</code>
                {f.found ? (
                  <span className="card__sub">{tx('configureTest.pinnedToTheRevisionAt', { path: f.path, size: fmtBytes(f.size) })}</span>
                ) : (
                  <span>{tr('configureTest.missingUploadItAsOn', { link: <Link to={`/scripts?folder=${encodeURIComponent(f.path.split('/').slice(0, -1).join('/'))}`}>{tx('configureTest.scriptsPage')}</Link>, path: f.path })}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div style={{ display: 'grid', gap: 6 }}>
        <span className="field__label"><Term id="env-var">{tx('configureTest.scriptVariablesEnv')}</Term></span>
        {(globals.data?.length ?? 0) > 0 && (
          <div className="toolbar" style={{ fontSize: 12 }}>
            <span className="field__hint">{tx('configureTest.global')}</span>
            {globals.data!.map((g) => (
              <span key={g.name} className="chip" title={g.secret ? tx('configureTest.secret') : (g.value ?? '')}>
                {g.secret ? '🔒 ' : ''}{g.name}
              </span>
            ))}
            <Link to="/settings#env">{tx('configureTest.manageInSettings')}</Link>
          </div>
        )}
        {env.map((e, i) => (
          <div key={i} style={{ display: 'flex', gap: 6 }}>
            <input className="input mono" style={{ flex: 1 }} placeholder="BASE_URL" data-ui={`env-name-${i + 1}`} aria-label={tx('configureTest.variableName')} value={e.name} onChange={(ev) => upd(i, { name: ev.target.value })} aria-invalid={!!error && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(e.name)} />
            <input className="input mono" style={{ flex: 2 }} placeholder={tx('configureTest.valueForThisTest')} data-ui={`env-value-${i + 1}`} data-ui-secret aria-label={tx('common.valueOf', { name: e.name || tx('common.variable') })} value={e.value} onChange={(ev) => upd(i, { value: ev.target.value })} />
            <Button variant="ghost" aria-label={tx('common.delete')} onClick={() => onEnv(env.filter((_, j) => j !== i))}>
              ✕
            </Button>
          </div>
        ))}
        {error && <span className="field__error">{error}</span>}
        {missing.length > 0 && (
          <span className="field__hint">{tr('configureTest.variablesTheScriptReadsThat', { list: missing.map((m) => <code key={m}>{m} </code>) })}</span>
        )}
        <div className="toolbar">
          <Button size="sm" data-ui="env-add" data-ui-press onClick={() => onEnv([...env, { name: missing[0] ?? '', value: '' }])}>{tx('configureTest.valueForThisTestOnly')}</Button>
          <span className="field__hint">{tx('configureTest.overridesTheGlobalValueWith')}</span>
        </div>
      </div>
    </div>
  )
}
