/** 'mock' is the fake engine in the browser, 'http' is a real engine server. */
export const API_MODE: 'mock' | 'http' = import.meta.env.VITE_API === 'http' ? 'http' : 'mock'
