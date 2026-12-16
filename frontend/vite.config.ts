/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { cspPlugin } from './vite-plugins/csp.ts'

/** Vendor groups keep the entry chunk small and let libraries cache across deploys. */
const VENDOR_GROUPS: { name: string; test: RegExp }[] = [
  { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom|cookie|set-cookie-parser)[\\/]/ },
  { name: 'vendor-motion', test: /node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/ },
  { name: 'vendor-markdown', test: /node_modules[\\/](react-markdown|remark-[^\\/]+|rehype-[^\\/]+|micromark[^\\/]*|mdast-[^\\/]+|hast-[^\\/]+|unist-[^\\/]+|unified|vfile[^\\/]*|property-information|space-separated-tokens|comma-separated-tokens|decode-named-character-reference|character-entities[^\\/]*|devlop|bail|trough|is-plain-obj|zwitch|longest-streak|markdown-table|ccount|escape-string-regexp|trim-lines|html-url-attributes|style-to-js|style-to-object|inline-style-parser|estree-util-[^\\/]+)[\\/]/ },
  { name: 'vendor-data', test: /node_modules[\\/](@tanstack|zustand|date-fns)[\\/]/ },
  { name: 'vendor-ui', test: /node_modules[\\/](cmdk|sonner|lucide-react|@radix-ui|tailwind-merge|clsx|use-sync-external-store)[\\/]/ },
]

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const proxyTarget = env.VITE_PROXY_TARGET || 'http://localhost:3000'

  return {
    plugins: [react(), tailwindcss(), cspPlugin({ apiUrl: env.VITE_API_URL, enabled: env.VITE_CSP !== 'off' })],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: proxyTarget,
          changeOrigin: true,
          // Make sure Server-Sent Events from POST /api/ai/chat stream through
          // untouched: no compression, no buffering by intermediaries.
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq, req) => {
              if (req.url?.startsWith('/api/ai/chat')) proxyReq.setHeader('accept-encoding', 'identity')
            })
            proxy.on('proxyRes', (proxyRes) => {
              const type = proxyRes.headers['content-type'] ?? ''
              if (type.includes('text/event-stream')) {
                proxyRes.headers['cache-control'] = 'no-cache, no-transform'
                proxyRes.headers['x-accel-buffering'] = 'no'
                delete proxyRes.headers['content-length']
              }
            })
          },
        },
      },
    },
    build: {
      chunkSizeWarningLimit: 600,
      rolldownOptions: {
        output: {
          codeSplitting: { groups: VENDOR_GROUPS },
        },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      css: false,
      restoreMocks: true,
    },
  }
})
