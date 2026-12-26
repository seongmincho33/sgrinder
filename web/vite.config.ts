import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'

// With VITE_API=http, proxies to a real engine server (127.0.0.1:7777 by default).
const engine = process.env.SGRINDER_ENGINE ?? 'http://127.0.0.1:7777'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    proxy: {
      // The Host header stays as is: the controller refuses pages from another origin.
      '/api': { target: engine, ws: true },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('codemirror') || id.includes('@lezer')) return 'editor'
          if (id.includes('uplot')) return 'charts'
        },
      },
    },
  },
  test: {
    environment: 'node',
  },
})
