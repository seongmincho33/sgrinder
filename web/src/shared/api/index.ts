import { API_MODE } from '@/shared/config'
import type { SgrinderApi } from './client'
import { httpApi } from './http'
import { createMockApi } from './mock'

export const api: SgrinderApi = API_MODE === 'http' ? httpApi : createMockApi()

export * from './types'
export { ApiError } from './client'
export type { ConnectionState, LiveHandlers, LiveSubscription, SgrinderApi } from './client'
export { createMockApi } from './mock'
export { DEFAULT_SLO, defaultTestConfig } from './defaults'
export { assistantApi, splitNdjson } from './assistant'
export type {
  AssistantBlock,
  AssistantMessage,
  AssistantModel,
  AssistantSettings,
  ChatEvent,
  ChatRequest,
  ConfirmItem,
  PageContext,
} from './assistant'
