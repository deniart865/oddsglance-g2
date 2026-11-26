import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    host: true,
    port: 5173,
    proxy: {
      // Dev only: forward API calls to the local OddsGlance proxy backend
      // (npm run server). Production builds use VITE_API_BASE instead.
      '/api': 'http://localhost:8787',
    },
  },
  build: { target: 'esnext' },
})
