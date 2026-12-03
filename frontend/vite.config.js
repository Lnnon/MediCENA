import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { hostname } from 'node:os'

// Keep the browser's Host so uploaded-file and reset URLs use the LAN address.
// This loopback target is server-to-server; other devices only need port 5173.
const proxy = {
  '/api': { target: 'http://127.0.0.1:8000', changeOrigin: false },
  '/media': { target: 'http://127.0.0.1:8000', changeOrigin: false },
}
const allowedHosts = [hostname().toLowerCase()]

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Keep the running app's optimized modules separate from ad-hoc SSR checks.
  cacheDir: 'node_modules/.vite-medicena',
  optimizeDeps: { include: ['tesseract.js'] },
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts,
    proxy,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    strictPort: true,
    allowedHosts,
    proxy,
  },
})
