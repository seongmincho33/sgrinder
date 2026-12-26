import { serverText } from '@/shared/i18n'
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

/** 화면이 쓰는 컨트롤 API. 실제 HTTP 구현과 목업 구현이 같은 계약을 따릅니다. */
export interface SgrinderApi {
  // 테스트
  listTests(q: TestListQuery): Promise<TestListPage>
  getTest(id: string): Promise<TestRun>
  createTest(req: CreateTestRequest): Promise<TestRun>
  /** 저장만 한(ready) 테스트의 이름·설정 고치기 */
  updateTest(id: string, req: CreateTestRequest): Promise<TestRun>
  /** 저장만 한(ready) 테스트 실행. 시각을 주면 예약 */
  startTest(id: string, scheduledAt?: number | null): Promise<TestRun>
  /** 실행 중이면 중지, 예약이면 취소 */
  stopTest(id: string): Promise<void>
  deleteTests(ids: string[]): Promise<void>
  setComment(id: string, comment: string): Promise<void>
  /** 같은 스크립트의 기준 실행으로 정하거나 해제 (스크립트마다 하나) */
  setBaseline(id: string, baseline: boolean): Promise<void>
  subscribe(id: string, h: LiveHandlers): LiveSubscription

  // 스크립트 저장소
  listScripts(): Promise<ScriptEntry[]>
  getScript(path: string, revision?: number): Promise<ScriptFile>
  /** 새 리비전을 만들고 그 번호를 돌려줌 */
  saveScript(path: string, content: string, message: string): Promise<number>
  createFolder(path: string): Promise<void>
  deleteScripts(paths: string[]): Promise<void>
  listRevisions(path: string): Promise<ScriptRevision[]>
  /** path 를 주면 그 폴더의 데이터 파일(data.csv 등)을 찾고, env 는 전역 변수 위에 덮어씀 */
  validateScript(content: string, targetHosts: TargetHost[], opts?: { path?: string; env?: EnvVar[]; param?: string }): Promise<ScriptValidation>

  // 전역 변수·비밀값
  listEnv(): Promise<GlobalVar[]>
  saveEnv(vars: GlobalVarInput[]): Promise<GlobalVar[]>

  // 에이전트
  listAgents(): Promise<Agent[]>
  setAgentApproved(id: string, approved: boolean): Promise<void>
  stopAgents(ids: string[]): Promise<void>
  updateAgents(ids: string[]): Promise<void>
  /** 최근 자원 사용량 (최대 5분) */
  agentMonitor(id: string): Promise<MonitorSample[]>
}

/** 컨트롤러가 거절한 요청. 문구는 화면 언어로 바꿔 둡니다. */
export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(serverText(message))
    this.status = status
  }
}
