# FreelancePilot — frontend

React 19 + TypeScript + Vite, TanStack Query, zustand, Tailwind 4, motion, dnd-kit, cmdk, recharts.
Built against [`docs/API_CONTRACT.md`](../docs/API_CONTRACT.md); the typed client lives in `src/lib/api.ts` + `src/types.ts`.

```bash
npm install
npm run dev        # http://localhost:5173, proxies /api → http://localhost:3000 (SSE-safe)
npm run dev:mock   # same UI against an in-browser mock API (no backend needed)
npm test           # vitest (jsdom)
npm run build      # tsc -b && vite build
npm run lint       # oxlint
```

Environment (`.env.example`): `VITE_API_URL` (call an API origin directly instead of the proxy), `VITE_PROXY_TARGET` (dev proxy target), `VITE_MOCK` (`true` = mock API, loaded via dynamic import and excluded from production builds), `VITE_CSP` (`off` skips the Content-Security-Policy meta tag the build adds; see `vite-plugins/csp.ts`).

Mock mode tips: sign in with any credentials (password `wrong` returns 401) or “Try the demo”. Set `localStorage['fp-mock-ai'] = 'off'` to see the app with AI disabled; delete `localStorage['fp-mock-db']` to reset data. In the copilot, messages containing “delete” trigger a confirmation, “fail” an error, “cold”, “promise/Acme”, “draft” and “add task …” exercise tools, sources and citations.

Layout: `src/app` (router, providers, shell, palette, shortcuts), `src/features/<area>` (pages, hooks, feature components), `src/components/ui` (design-system primitives), `src/lib` (api, SSE parser, formatters, quick-add parser, query keys), `src/stores` (auth, theme, ui), `src/hooks`, `src/mocks`, `src/test`.
