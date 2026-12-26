import { serverText } from '@/shared/i18n'
import type { SecurityState } from './security'
import type {
  Agent,
  CreateTestRequest,
  EnvVar,
  GlobalVar,
  GlobalVarInput,
  LiveEvent,
  MonitorSample,
  ScriptEntry,
  ScriptFile,
  ScriptRevision,
  ScriptValidation,
  TargetHost,
  TestListPage,
  TestListQuery,
  TestRun,
} from './types'

export type ConnectionState = 'connecting' | 'open' | 'closed'

export interface LiveSubscription {
  close(): void
}

export interface LiveHandlers {
  onEvent(e: LiveEvent): void
  onConnection?(s: ConnectionState): void
}

/** Control API used by the screens. The real HTTP implementation and the mock follow the same contract. */
export interface SgrinderApi {
  // Tests
  listTests(q: TestListQuery): Promise<TestListPage>
  getTest(id: string): Promise<TestRun>
  createTest(req: CreateTestRequest): Promise<TestRun>
  /** Edits the name and settings of a test that was only saved (ready) */
  updateTest(id: string, req: CreateTestRequest): Promise<TestRun>
  /** Runs a test that was only saved (ready). Schedules it if a time is given */
  startTest(id: string, scheduledAt?: number | null): Promise<TestRun>
  /** Stops it if running, cancels it if scheduled */
  stopTest(id: string): Promise<void>
  deleteTests(ids: string[]): Promise<void>
  setComment(id: string, comment: string): Promise<void>
  /** Makes it the baseline run of its script, or removes it (one per script) */
  setBaseline(id: string, baseline: boolean): Promise<void>
  /** Result of the security check, and the servers it covers */
  getSecurity(id: string): Promise<SecurityState>
  /** Starts a check. Call it only after the person confirmed that they may check these servers */
  checkSecurity(id: string): Promise<SecurityState>
  /** Servers a test with this script would check */
  securityTargets(content: string, env: EnvVar[]): Promise<string[]>
  subscribe(id: string, h: LiveHandlers): LiveSubscription

  // Script storage
  listScripts(): Promise<ScriptEntry[]>
  getScript(path: string, revision?: number): Promise<ScriptFile>
  /** Creates a new revision and returns its number */
  saveScript(path: string, content: string, message: string): Promise<number>
  createFolder(path: string): Promise<void>
  deleteScripts(paths: string[]): Promise<void>
  listRevisions(path: string): Promise<ScriptRevision[]>
  /** With path, data files (data.csv and so on) are looked up in that folder. env overrides the global variables */
  validateScript(content: string, targetHosts: TargetHost[], opts?: { path?: string; env?: EnvVar[]; param?: string }): Promise<ScriptValidation>

  // Global variables and secrets
  listEnv(): Promise<GlobalVar[]>
  saveEnv(vars: GlobalVarInput[]): Promise<GlobalVar[]>

  // Agents
  listAgents(): Promise<Agent[]>
  setAgentApproved(id: string, approved: boolean): Promise<void>
  stopAgents(ids: string[]): Promise<void>
  updateAgents(ids: string[]): Promise<void>
  /** Recent resource use (up to 5 minutes) */
  agentMonitor(id: string): Promise<MonitorSample[]>
}

/** A request the controller refused. The message is already translated to the UI language. */
export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(serverText(message))
    this.status = status
  }
}
