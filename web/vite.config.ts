import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'

// VITE_API=http 로 실행하면 실제 엔진 서버(기본 127.0.0.1:7777)로 프록시합니다.
const engine = process.env.SGRINDER_ENGINE ?? 'http://127.0.0.1:7777'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    proxy: {
      '/api': { target: engine, ws: true, changeOrigin: true },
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
