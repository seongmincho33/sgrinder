import { API_MODE } from '@/shared/config'
import type { SgrinderApi } from './client'
import { httpApi } from './http'
import { createMockApi } from './mock'

export const api: SgrinderApi = API_MODE === 'http' ? httpApi : createMockApi()

export * from './types'
export { ApiError } from './client'
export type { ConnectionState, LiveHandlers, LiveSubscription, SgrinderApi } from './client'
export { createMockApi } from './mock'
export { BASIC_SCRIPT, MAX_RPS_SCRIPT } from './mock/examples'
