import type {
  CreateTestRequest,
  LiveEvent,
  ScriptCheckResult,
  TestRun,
  TestRunSummary,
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
  listTests(): Promise<TestRunSummary[]>
  getTest(id: string): Promise<TestRun>
  createTest(req: CreateTestRequest): Promise<TestRun>
  stopTest(id: string): Promise<void>
  checkScript(script: string): Promise<ScriptCheckResult>
  subscribe(id: string, h: LiveHandlers): LiveSubscription
}

export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
