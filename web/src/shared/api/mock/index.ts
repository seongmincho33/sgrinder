import { ApiError, type LiveHandlers, type SgrinderApi } from '../client'
import { defaultTestConfig } from '../defaults'
import type {
  Agent,
  DataFileRef,
  GlobalVar,
  LiveEvent,
  MonitorSample,
  ScriptEntry,
  ScriptRevision,
  TestConfig,
  TestRun,
  TestRunSummary,
  TestStatus,
} from '../types'
import { BASIC_SCRIPT, LOGIN_SCRIPT, MAX_RPS_SCRIPT, USERS_CSV } from './examples'
import { applyOverrides, checkScript, configToOverrides, dataFileNames, fakeValidationLog } from './script'
import { isActive } from '../types'
import { Simulator } from './simulator'
import { connectionDelete, connectionGet, connectionList, connectionOptions, connectionStart, connectionStop } from './connection'
import { securityDelete, securityGet, securityList, securityOptions, securityStart } from './security'

interface Entry {
  run: TestRun
  sim: Simulator
  listeners: Set<LiveHandlers>
  timer?: ReturnType<typeof setInterval>
  startTimer?: ReturnType<typeof setTimeout>
}

interface StoredScript {
  kind: 'file' | 'dir'
  revisions: (ScriptRevision & { content: string })[]
}

const delay = (ms = 120) => new Promise((r) => setTimeout(r, ms))
const clone = <T>(v: T): T => structuredClone(v)
const GB = 1024 ** 3

/**
 * A fake controller that runs in the browser. It keeps the same contract as the real server (SgrinderApi),
 * so the screens do not know which one they talk to. A smaller tickMs plays it like a fast-forward.
 */
export function createMockApi(opts: { tickMs?: number; seed?: boolean } = {}): SgrinderApi {
  const tickMs = opts.tickMs ?? 1000
  const tests = new Map<string, Entry>()
  let seq = 0

  // ── Script storage ──
  const scripts = new Map<string, StoredScript>()
  const putFile = (path: string, content: string, message: string, at = Date.now()) => {
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/')
      if (!scripts.has(dir)) scripts.set(dir, { kind: 'dir', revisions: [] })
    }
    const s = scripts.get(path) ?? { kind: 'file' as const, revisions: [] }
    const revision = (s.revisions.at(-1)?.revision ?? 0) + 1
    s.revisions.push({ revision, at_unix_ms: at, message, content })
    scripts.set(path, s)
    return revision
  }
  const readFile = (path: string, revision?: number | null) => {
    const s = scripts.get(path)
    if (!s || s.kind !== 'file') throw new ApiError(404, `Script ${path} not found`)
    const r = revision ? s.revisions.find((x) => x.revision === revision) : s.revisions.at(-1)
    if (!r) throw new ApiError(404, `${path} has no revision ${revision}`)
    return r
  }
  const now0 = Date.now()
  putFile('examples/basic.lua', BASIC_SCRIPT.replace('sleep(0.1)', 'sleep(0.2)'), 'First version', now0 - 3 * 86_400_000)
  putFile('examples/basic.lua', BASIC_SCRIPT, 'Set the pause to 0.1 s', now0 - 2 * 86_400_000)
  putFile('examples/max_rps.lua', MAX_RPS_SCRIPT, 'Measure maximum throughput', now0 - 2 * 86_400_000)
  putFile('shop/login.lua', LOGIN_SCRIPT, 'Login scenario', now0 - 86_400_000)
  putFile('shop/resources/users.csv', USERS_CSV, 'Test accounts', now0 - 86_400_000)

  // ── Global variables and secrets ──
  let envVars: { name: string; value: string; secret: boolean }[] = [
    { name: 'BASE_URL', value: 'http://api.shop.local', secret: false },
    { name: 'API_TOKEN', value: 'tok_live_51Hx9QaZ', secret: true },
  ]
  const publicEnv = (): GlobalVar[] =>
    envVars.map((v) => ({ name: v.name, secret: v.secret, value: v.secret ? null : v.value, hint: v.secret ? `…${v.value.slice(-2)}` : null }))
  /** Finds files for data.csv and so on relative to the script's folder, and pins their revisions */
  const resolveDataFiles = (scriptPath: string, content: string): DataFileRef[] => {
    const dir = scriptPath.includes('/') ? scriptPath.slice(0, scriptPath.lastIndexOf('/')) : ''
    return dataFileNames(content).map((name) => {
      const path = dir ? `${dir}/${name}` : name
      const s = scripts.get(path)
      const last = s?.kind === 'file' ? s.revisions.at(-1) : undefined
      if (!last) throw new ApiError(400, `The data file \`${name}\` read by the script is missing. Upload it as ${path} on the Scripts page`)
      return { name, path, revision: last.revision, size: new Blob([last.content]).size }
    })
  }

  // ── Agents ──
  const agents: Agent[] = [1, 2, 3, 4, 5].map((i) => ({
    id: `a${i}`,
    name: `agent-${i}`,
    host: `10.0.1.${10 + i}`,
    port: 12000 + i,
    region: i <= 3 ? 'seoul' : 'tokyo',
    version: i === 5 ? '0.0.9' : '0.1.0',
    state: i === 4 ? 'offline' : 'ready',
    approved: i !== 5,
    cpu_pct: 0,
    mem_used_bytes: 0.4 * GB,
    mem_total_bytes: 8 * GB,
    rx_bps: 0,
    tx_bps: 0,
    test_id: null,
  }))
  const agentHistory = new Map<string, MonitorSample[]>(agents.map((a) => [a.id, []]))
  let agentClock = 0
  let agentTimer: ReturnType<typeof setInterval> | undefined
  const sampleAgents = () => {
    agentClock++
    for (const a of agents) {
      if (a.state === 'offline') continue
      if (a.state !== 'busy') {
        a.cpu_pct = 1 + Math.random() * 3
        a.mem_used_bytes = (0.4 + Math.random() * 0.02) * GB
        a.rx_bps = Math.random() * 2000
        a.tx_bps = Math.random() * 2000
      }
      const h = agentHistory.get(a.id)!
      h.push({ elapsed_secs: agentClock, cpu_pct: a.cpu_pct, mem_used_bytes: a.mem_used_bytes, mem_total_bytes: a.mem_total_bytes, rx_bps: a.rx_bps, tx_bps: a.tx_bps })
      if (h.length > 300) h.shift()
    }
  }
  const ensureAgentClock = () => {
    if (!agentTimer) {
      for (let i = 0; i < 60; i++) sampleAgents()
      agentTimer = setInterval(sampleAgents, 1000)
    }
  }
  const usable = () => agents.filter((a) => a.approved && a.state === 'ready')

  // ── Tests ──
  const emit = (e: Entry, ev: LiveEvent) => {
    for (const l of e.listeners) l.onEvent(clone(ev))
  }
  const setStatus = (e: Entry, status: TestStatus, error: string | null = null) => {
    e.run.status = status
    e.run.error = error
    emit(e, { type: 'status', status, error })
  }
  const releaseAgents = (id: string) => {
    for (const a of agents) if (a.test_id === id) Object.assign(a, { state: 'ready', test_id: null })
  }
  const finish = (e: Entry) => {
    clearInterval(e.timer)
    releaseAgents(e.run.id)
    e.run.report = e.sim.report()
    if (e.sim.endReason === 'slo_breach') e.run.logs.push({ at_unix_ms: Date.now(), level: 'warn', source: 'controller', message: `Stopping automatically because a goal was missed: ${e.sim.abortReason}` })
    setStatus(e, e.sim.endReason === 'duration' || e.sim.endReason === 'iterations' ? 'finished' : 'stopped')
    emit(e, { type: 'report', report: e.run.report })
  }

  const wire = (e: Entry) => {
    e.sim.onLog = (entry) => {
      e.run.logs.push(entry)
      emit(e, { type: 'log', entry })
    }
    e.sim.onMonitor = (kind, name, sample) => {
      if (kind === 'agent') {
        const a = agents.find((x) => x.test_id === e.run.id && x.name === name)
        if (a) Object.assign(a, { cpu_pct: sample.cpu_pct, mem_used_bytes: sample.mem_used_bytes, rx_bps: sample.rx_bps, tx_bps: sample.tx_bps })
      }
      emit(e, { type: 'monitor', kind, name, sample })
    }
    e.sim.onSamples = (samples) => emit(e, { type: 'error_samples', samples })
  }

  const add = (p: {
    name: string
    config: TestConfig
    createdAt: number
    tags?: string[]
    description?: string
    scheduledAt?: number | null
    seedTicks?: number
    failed?: string
    baseline?: boolean
    comment?: string
  }) => {
    const id = `t${String(++seq).padStart(4, '0')}`
    const file = readFile(p.config.script_path, p.config.script_revision)
    const chk = checkScript(file.content)
    if (!chk.ok) throw new ApiError(400, chk.error)
    const merged = applyOverrides(chk.options, configToOverrides(p.config))
    if (!merged.ok) throw new ApiError(400, merged.error)
    if (p.config.load_model === 'rate') {
      if (!p.config.rate || p.config.rate <= 0) throw new ApiError(400, 'Enter how many iterations to start per second')
      if (p.config.threshold !== 'duration') throw new ApiError(400, 'A requests-per-second (arrival rate) test can only end by duration')
      merged.options.rate = p.config.rate / p.config.agents
    }
    const dataFiles = resolveDataFiles(p.config.script_path, file.content)
    const startedAt = p.scheduledAt ?? p.createdAt
    const sim = new Simulator(p.config, merged.options, file.content, seq * 7919, startedAt)
    const e: Entry = {
      run: {
        id,
        name: p.name,
        description: p.description ?? '',
        tags: p.tags ?? [],
        status: p.scheduledAt && p.scheduledAt > Date.now() ? 'scheduled' : 'queued',
        created_at_unix_ms: p.createdAt,
        scheduled_at_unix_ms: p.scheduledAt ?? null,
        started_at_unix_ms: null,
        config: p.config,
        script: file.content,
        script_revision: file.revision,
        options: merged.options,
        report: null,
        error: null,
        comment: p.comment ?? '',
        logs: [],
        baseline: p.baseline ?? false,
        data_files: dataFiles,
      },
      sim,
      listeners: new Set(),
    }
    tests.set(id, e)
    if (p.failed) {
      e.run.status = 'failed'
      e.run.error = p.failed
      e.run.logs.push({ at_unix_ms: p.createdAt, level: 'error', source: 'agent-1', message: p.failed })
    } else if (p.seedTicks !== undefined) {
      e.run.started_at_unix_ms = startedAt
      sim.onLog = (entry) => e.run.logs.push(entry)
      sim.begin()
      for (let i = 0; i < p.seedTicks && !sim.done; i++) sim.step()
      if (!sim.done) {
        sim.stopping = true
        sim.step()
      }
      e.run.report = sim.report()
      e.run.status = sim.endReason === 'interrupted' || sim.endReason === 'slo_breach' ? 'stopped' : 'finished'
    }
    return e
  }

  const start = (e: Entry) => {
    const go = () => {
      if (e.run.status !== 'queued' && e.run.status !== 'scheduled') return
      const free = usable()
      if (free.length < e.run.config.agents) {
        e.run.logs.push({ at_unix_ms: Date.now(), level: 'error', source: 'controller', message: `Not enough agents available (needed ${e.run.config.agents}, available ${free.length})` })
        setStatus(e, 'failed', `Not enough agents available (needed ${e.run.config.agents}, available ${free.length})`)
        return
      }
      const picked = free.slice(0, e.run.config.agents)
      picked.forEach((a) => Object.assign(a, { state: 'busy', test_id: e.run.id }))
      e.sim.setAgentNames(picked.map((a) => a.name))
      e.run.started_at_unix_ms = Date.now()
      setStatus(e, 'queued')
      wire(e)
      e.sim.begin()
      setTimeout(() => {
        if (e.run.status !== 'queued') return
        setStatus(e, 'running')
        e.timer = setInterval(() => {
          const tick = e.sim.step()
          if (tick) emit(e, { type: 'tick', tick })
          if (e.sim.done) finish(e)
        }, tickMs * Math.max(1, e.run.config.sampling_interval))
      }, 300)
    }
    const wait = (e.run.scheduled_at_unix_ms ?? 0) - Date.now()
    if (wait > 0) e.startTimer = setTimeout(go, wait)
    else go()
  }

  if (opts.seed !== false) {
    const now = Date.now()
    const cfg = (path: string, patch: Partial<TestConfig>): TestConfig => {
      const chk = checkScript(readFile(path).content)
      return { ...defaultTestConfig(path, chk.ok ? chk.options : null), ...patch }
    }
    add({
      name: 'Long soak (1 hour)',
      tags: ['soak', 'order'],
      description: 'Reproduces the window that overlaps the nightly batch',
      config: cfg('examples/basic.lua', {
        agents: 3,
        vusers_per_agent: 100,
        duration: '1h',
        ramp_up: { enabled: true, initial: 10, step: 10, initial_sleep: '0s', interval: '10s' },
        target_hosts: [{ domain: 'api.shop.local', ip: '10.0.2.20' }, { domain: 'db.shop.local', ip: null }],
        ignore_samples: 10,
      }),
      createdAt: now - 86_400_000,
      seedTicks: 3600,
    })
    add({
      name: 'Maximum throughput',
      tags: ['capacity'],
      config: cfg('examples/max_rps.lua', { agents: 2, target_hosts: [{ domain: '127.0.0.1', ip: null }] }),
      createdAt: now - 7_200_000,
      seedTicks: 60,
    })
    add({
      name: 'Login scenario',
      tags: ['login'],
      config: cfg('shop/login.lua', {}),
      createdAt: now - 3_600_000,
      failed: "shop/login.lua:12: attempt to call a nil value (global 'htpp')",
    })
    // Several earlier runs of the same script, for the trend and comparison screens.
    for (const [i, days] of [5, 4, 3, 2].entries()) {
      add({
        name: i === 0 ? 'Orders API smoke (baseline)' : `Orders API smoke #${i + 1}`,
        tags: ['smoke', 'order'],
        config: cfg('examples/basic.lua', { vusers_per_agent: 50, duration: '30s', target_hosts: [{ domain: 'api.shop.local', ip: null }] }),
        createdAt: now - days * 86_400_000,
        seedTicks: 30,
        baseline: i === 0,
        comment: i === 0 ? 'Baseline for release v2.3' : '',
      })
    }
    add({
      name: 'Orders API smoke',
      tags: ['smoke', 'order'],
      config: cfg('examples/basic.lua', { vusers_per_agent: 50, duration: '30s', target_hosts: [{ domain: 'api.shop.local', ip: null }] }),
      createdAt: now - 1_800_000,
      seedTicks: 30,
    })
    add({
      name: 'Hold 300 per second (arrival rate)',
      tags: ['rate', 'order'],
      config: cfg('examples/basic.lua', {
        agents: 2,
        vusers_per_agent: 40,
        duration: '2m',
        load_model: 'rate',
        rate: 300,
        target_hosts: [{ domain: 'api.shop.local', ip: null }],
      }),
      createdAt: now - 900_000,
      seedTicks: 120,
    })
    const sched = add({
      name: "Tomorrow's morning peak",
      tags: ['peak', 'order'],
      config: cfg('examples/basic.lua', { agents: 2, vusers_per_agent: 200, duration: '10m' }),
      createdAt: now - 600_000,
      scheduledAt: now + 9 * 3_600_000,
    })
    start(sched)
    const ready = add({
      name: 'Payment API load (saved only)',
      tags: ['payment'],
      description: 'To run before the release',
      config: cfg('examples/basic.lua', { agents: 1, vusers_per_agent: 100, duration: '5m', target_hosts: [{ domain: 'api.shop.local', ip: null }] }),
      createdAt: now - 300_000,
    })
    ready.run.status = 'ready'
  }

  const get = (id: string) => {
    const e = tests.get(id)
    if (!e) throw new ApiError(404, 'Test not found')
    return e
  }

  const summary = ({ run }: Entry): TestRunSummary => ({
    id: run.id,
    name: run.name,
    tags: run.tags,
    status: run.status,
    created_at_unix_ms: run.created_at_unix_ms,
    scheduled_at_unix_ms: run.scheduled_at_unix_ms,
    started_at_unix_ms: run.started_at_unix_ms,
    script_path: run.config.script_path,
    config: run.config,
    error: run.error,
    summary: run.report && {
      duration_secs: run.report.duration_secs,
      rps: run.report.rps,
      peak_rps: run.report.total.peak_rps,
      requests: run.report.total.count,
      errors: run.report.total.errors,
      mean_ms: run.report.total.mean_ms,
      p95_ms: run.report.total.p95_ms,
      p99_ms: run.report.total.p99_ms,
      iterations: run.report.iterations,
      script_errors: Object.values(run.report.script_errors).reduce((a, b) => a + b, 0),
      end_reason: run.report.end_reason,
      abort_reason: run.report.abort_reason ?? null,
    },
    baseline: run.baseline ?? false,
  })

  return {
    async listTests(q) {
      await delay()
      const all = [...tests.values()].sort((a, b) => b.run.created_at_unix_ms - a.run.created_at_unix_ms)
      const tags = [...new Set(all.flatMap((e) => e.run.tags))].sort()
      const text = q.q?.trim().toLowerCase()
      const filtered = all.filter(({ run }) => {
        if (q.tag && !run.tags.includes(q.tag)) return false
        if (q.filter === 'running' && !['queued', 'running', 'stopping'].includes(run.status)) return false
        if (q.filter === 'scheduled' && run.status !== 'scheduled') return false
        if (q.filter === 'ready' && run.status !== 'ready') return false
        if (q.filter === 'done' && !run.report) return false
        if (q.script && run.config.script_path !== q.script) return false
        if (text && !`${run.name} ${run.description} ${run.config.script_path}`.toLowerCase().includes(text)) return false
        return true
      })
      const size = q.size ?? 20
      const page = q.page ?? 0
      return { items: filtered.slice(page * size, page * size + size).map(summary), total: filtered.length, tags }
    },
    async getTest(id) {
      await delay()
      return clone(get(id).run)
    },
    async createTest(req) {
      await delay()
      if (!req.config.script_path) throw new ApiError(400, 'Choose a script')
      const e = add({
        name: req.name || 'Untitled test',
        description: req.description,
        tags: req.tags,
        config: req.config,
        createdAt: Date.now(),
        scheduledAt: req.start === false ? null : req.scheduled_at_unix_ms,
      })
      if (req.start === false) e.run.status = 'ready'
      else start(e)
      return clone(e.run)
    },
    async updateTest(id, req) {
      await delay()
      const old = get(id)
      if (old.run.status !== 'ready') throw new ApiError(409, "A test that has already run can't be edited. Clone it to make a new one")
      if (!req.config.script_path) throw new ApiError(400, 'Choose a script')
      const e = add({ name: req.name || 'Untitled test', description: req.description, tags: req.tags, config: req.config, createdAt: old.run.created_at_unix_ms })
      tests.delete(e.run.id)
      seq--
      e.run.id = id
      e.run.status = 'ready'
      tests.set(id, e)
      return clone(e.run)
    },
    async startTest(id, scheduledAt) {
      await delay()
      const e = get(id)
      if (e.run.status !== 'ready') throw new ApiError(409, 'This test has already run or is running')
      const at = scheduledAt && scheduledAt > Date.now() ? scheduledAt : null
      e.run.scheduled_at_unix_ms = at
      setStatus(e, at ? 'scheduled' : 'queued')
      start(e)
      return clone(e.run)
    },
    async stopTest(id) {
      await delay()
      const e = get(id)
      if (e.run.status === 'scheduled') {
        clearTimeout(e.startTimer)
        setStatus(e, 'canceled')
      } else if (e.run.status === 'queued') {
        e.sim.stopping = true
        e.sim.endReason = 'interrupted'
        finish(e)
      } else if (e.run.status === 'running') {
        e.sim.stopping = true
        setStatus(e, 'stopping')
      }
    },
    async deleteTests(ids) {
      await delay()
      for (const id of ids) {
        const e = tests.get(id)
        if (!e) continue
        if (['queued', 'running', 'stopping'].includes(e.run.status)) throw new ApiError(409, "A running test can't be deleted. Stop it first")
      }
      for (const id of ids) {
        clearTimeout(tests.get(id)?.startTimer)
        tests.delete(id)
      }
    },
    async setComment(id, comment) {
      await delay()
      get(id).run.comment = comment
    },
    async setBaseline(id, baseline) {
      await delay()
      const e = get(id)
      if (baseline && !e.run.report) throw new ApiError(400, 'Only a finished test can be the baseline')
      for (const x of tests.values()) {
        if (x.run.id === id) x.run.baseline = baseline
        else if (baseline && x.run.config.script_path === e.run.config.script_path) x.run.baseline = false
      }
    },
    async listSecurity() {
      await delay()
      return securityList()
    },
    async getSecurity(id) {
      await delay()
      return securityGet(id)
    },
    async securityOptions(test) {
      const runs = [...tests.values()].map((e) => e.run).filter((r) => r.report && (!test || r.id === test))
      return securityOptions(runs, [...tests.values()].some((e) => isActive(e.run.status)))
    },
    async startSecurity(r) {
      await delay()
      return securityStart(r)
    },
    async deleteSecurity(id) {
      securityDelete(id)
    },
    async listConnections() {
      await delay()
      return connectionList()
    },
    async getConnection(id) {
      await delay()
      return connectionGet(id)
    },
    async connectionOptions() {
      const runs = [...tests.values()].map((e) => e.run)
      return connectionOptions(runs.filter((r) => r.report), runs.some((r) => isActive(r.status)))
    },
    async startConnection(r) {
      await delay()
      return connectionStart(r)
    },
    async stopConnection(id) {
      connectionStop(id)
    },
    async deleteConnection(id) {
      connectionDelete(id)
    },
    subscribe(id, h) {
      let closed = false
      h.onConnection?.('connecting')
      setTimeout(() => {
        if (closed) return
        const e = tests.get(id)
        if (!e) {
          h.onConnection?.('closed')
          return
        }
        h.onConnection?.('open')
        h.onEvent(clone({ type: 'snapshot', test: e.run, timeline: e.sim.timeline, monitors: e.sim.monitors, error_samples: e.sim.errorSamples }))
        e.listeners.add(h)
      }, 50)
      return {
        close() {
          closed = true
          tests.get(id)?.listeners.delete(h)
        },
      }
    },

    async listScripts() {
      await delay()
      return [...scripts.entries()]
        .map(([path, s]): ScriptEntry => {
          const last = s.revisions.at(-1)
          return {
            path,
            kind: s.kind,
            size: last ? new Blob([last.content]).size : 0,
            revision: last?.revision ?? 0,
            modified_at_unix_ms: last?.at_unix_ms ?? 0,
            message: last?.message ?? '',
          }
        })
        .sort((a, b) => a.path.localeCompare(b.path))
    },
    async getScript(path, revision) {
      await delay()
      const r = readFile(path, revision)
      return { path, content: r.content, revision: r.revision }
    },
    async saveScript(path, content, message) {
      await delay()
      const p = path.replace(/^\/+/, '').trim()
      if (!p || p.endsWith('/')) throw new ApiError(400, 'The path is empty')
      if (scripts.get(p)?.kind === 'dir') throw new ApiError(409, `${p} is a folder`)
      return putFile(p, content, message || 'Edit')
    },
    async createFolder(path) {
      await delay()
      const p = path.replace(/^\/+|\/+$/g, '').trim()
      if (!p) throw new ApiError(400, 'The path is empty')
      if (scripts.has(p)) throw new ApiError(409, `${p} already exists`)
      const parts = p.split('/')
      for (let i = 1; i <= parts.length; i++) {
        const dir = parts.slice(0, i).join('/')
        if (!scripts.has(dir)) scripts.set(dir, { kind: 'dir', revisions: [] })
      }
    },
    async deleteScripts(paths) {
      await delay()
      for (const p of paths) for (const k of [...scripts.keys()]) if (k === p || k.startsWith(`${p}/`)) scripts.delete(k)
    },
    async listRevisions(path) {
      await delay()
      const s = scripts.get(path)
      if (!s) throw new ApiError(404, `Script ${path} not found`)
      return s.revisions.map(({ revision, at_unix_ms, message }) => ({ revision, at_unix_ms, message })).reverse()
    },
    async validateScript(content, targetHosts, o) {
      await delay(600)
      const chk = checkScript(content)
      if (!chk.ok) return { ok: false, log: [`Error loading the script: ${chk.error}`], options: null }
      const hosts = targetHosts.map((h) => `Target host: ${h.domain}${h.ip ? ` -> ${h.ip}` : ''}`)
      const path = o?.path ?? ''
      const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
      const files: string[] = []
      let missing = false
      for (const name of dataFileNames(content)) {
        const full = dir ? `${dir}/${name}` : name
        const f = scripts.get(full)
        if (f?.kind === 'file') files.push(`Data file ${name}: ${new Blob([f.revisions.at(-1)!.content]).size} bytes`)
        else {
          files.push(`Data file ${name} not found (upload it as ${full})`)
          missing = true
        }
      }
      if (missing) return { ok: false, log: [...hosts, ...files, 'Validation failed'], options: chk.options }
      return { ok: true, log: [...hosts, ...files, ...fakeValidationLog(content)], options: chk.options }
    },
    async listEnv() {
      await delay()
      return publicEnv()
    },
    async saveEnv(vars) {
      await delay()
      const next: typeof envVars = []
      for (const v of vars) {
        const name = v.name.trim()
        if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name))
          throw new ApiError(400, `Variable names can use only letters, digits and underscores, and can't start with a digit: ${name}`)
        if (next.some((x) => x.name === name)) throw new ApiError(400, `The same name appears twice: ${name}`)
        let value = v.value
        if (value == null) {
          const old = envVars.find((x) => x.name === name && x.secret)
          if (v.secret && !old) throw new ApiError(400, `Enter a value for the secret ${name}`)
          value = old?.value ?? ''
        }
        next.push({ name, value, secret: v.secret })
      }
      envVars = next
      return publicEnv()
    },

    async listAgents() {
      ensureAgentClock()
      await delay(60)
      return clone(agents)
    },
    async setAgentApproved(id, approved) {
      await delay()
      const a = agents.find((x) => x.id === id)
      if (!a) throw new ApiError(404, `No such agent: ${id}`)
      a.approved = approved
    },
    async stopAgents(ids) {
      await delay()
      for (const a of agents) if (ids.includes(a.id) && a.state !== 'busy') a.state = 'offline'
    },
    async updateAgents(ids) {
      await delay()
      for (const a of agents)
        if (ids.includes(a.id) && a.state === 'ready') {
          a.state = 'updating'
          setTimeout(() => Object.assign(a, { state: 'ready', version: '0.1.0' }), 3000)
        }
    },
    async agentMonitor(id) {
      ensureAgentClock()
      await delay(60)
      return clone(agentHistory.get(id) ?? [])
    },
  }
}
