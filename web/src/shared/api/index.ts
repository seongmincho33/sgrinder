import { API_MODE } from '@/shared/config'
import type { SgrinderApi } from './client'
import { httpApi } from './http'
import { createMockApi } from './mock'

export const api: SgrinderApi = API_MODE === 'http' ? httpApi : createMockApi()

export * from './types'
export { ApiError } from './client'
export type { ConnectionState, LiveHandlers, LiveSubscription, SgrinderApi } from './client'
export { createMockApi } from './mock'
export { DEFAULT_SLO, defaultTestConfig, PRACTICE_ENV } from './defaults'
export { assistantApi, splitNdjson } from './assistant'
export type {
  AssistantBlock,
  AssistantMessage,
  AssistantModel,
  AssistantSettings,
  ChatEvent,
  ChatRequest,
  ConfirmItem,
  PageContext, ScreenCall, ScreenResult,
} from './assistant'
export { mcpApi } from './mcp'
export type { McpApproval, McpSettings } from './mcp'
export type {
  ConnCode,
  ConnectionCheck,
  ConnectionOptions,
  ConnectionRequest,
  ConnectionSummary,
  ConnPath,
  ConnProblem,
  ConnStage,
  ConnState,
  ConnSteady,
  ConnStep,
  ConnTry,
  ConnVerdict,
  ConnView,
} from './connection'
export type { SecurityCheck, SecurityOptions, SecurityRequest, SecurityResult, SecurityStatus, SecuritySummary } from './security'
export { discoveryApi } from './discovery'
export type {
  DiscoveredService,
  DiscoveryAgent,
  DiscoveryOverview,
  HintId,
  ScanScope,
  SecurityHint,
  FlawReport,
  FlawSeverity,
  KnownNeighbors,
  NearbyDevice,
  NetInfo,
  NetworkPresence,
  Recommendation,
  Scan,
  ScanInput,
  ScanPlan,
  ScanStatus,
} from './discovery'
