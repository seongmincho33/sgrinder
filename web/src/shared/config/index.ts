/** 'mock' 이면 브라우저 안의 가짜 엔진, 'http' 이면 실제 엔진 서버. */
export const API_MODE: 'mock' | 'http' = import.meta.env.VITE_API === 'http' ? 'http' : 'mock'
