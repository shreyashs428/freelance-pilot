// Round 15 (bug round 10): the final sweep — features that work with no AI key, and mock/real parity.
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AI_DISABLED_STATUS } from '@/features/ai/hooks'
import KnowledgePage from '@/features/knowledge/knowledge-page'
import SettingsPage from '@/features/settings/settings-page'
import { qk } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth'
import { makeQueryClient, renderWithProviders } from '@/test/utils'
import type { User } from '@/types'
// The real export service, read as text (Vite `?raw`) to compare its column lists with the mock's.
import exportServiceSource from '../../../backend/src/import-export/import-export.service.ts?raw'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const USAGE = {
  days: 30, from: '2026-11-16T00:00:00.000Z', runs: 0, conversations: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, avgLatencyMs: 0, p95LatencyMs: 0,
  avgFirstTokenMs: null, avgSteps: 0, errorRate: 0, toolCalls: 0, toolErrors: 0, feedback: { up: 0, down: 0 },
  retrieval: { searches: 0, cacheHits: 0, cacheHitRate: 0 }, guardrails: { flagged: 0, blocked: 0 }, memory: { used: 0, saved: 0 },
  byProvider: [], byDay: [], topTools: [],
}

describe('with AI off, features that need no model key stay visible', () => {
  beforeEach(() => {
    useAuthStore.setState({ token: 't', user: { id: 'u1', name: 'Ada', email: 'ada@example.com', currency: 'USD', timezone: 'UTC', hourlyRate: 90 } as User })
    vi.stubGlobal('fetch', async (url: string) => {
      const path = new URL(url, 'http://x').pathname.replace(/^\/api/, '')
      if (path === '/ai/status') return json(AI_DISABLED_STATUS)
      if (path === '/ai/usage') return json(USAGE)
      if (path === '/ai/memories') return json([{ id: 'm1', content: 'Invoices go out on the 1st', category: 'workflow', source: 'user', pinned: false, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z' }])
      if (path === '/ai/rag/stats') return json({ chunks: 12, documents: 3, vectors: 12, bySourceType: {}, lastSyncedAt: null, watermark: null, embedder: 'local-hash-1024-v2', configuredEmbedder: 'local-hash-1024-v2', dimensions: 1024, lexical: 'fts5' })
      if (path === '/auth/me') return json(useAuthStore.getState().user)
      return json([])
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  const offClient = () => {
    const client = makeQueryClient()
    client.setQueryData(qk.aiStatus, AI_DISABLED_STATUS)
    return client
  }

  it('shows the Retrieval playground on the knowledge page (knowledge-base search runs without a key)', async () => {
    renderWithProviders(<KnowledgePage />, { client: offClient(), route: '/knowledge?tab=playground' })
    const tabs = screen.getByRole('tablist', { name: /knowledge sections/i })
    expect(within(tabs).getByRole('tab', { name: /retrieval playground/i })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('textbox', { name: /retrieval query/i })).toBeInTheDocument()
    expect(await screen.findByText('local-hash-1024-v2')).toBeInTheDocument()
    // The help text describes the rerankers the service really has.
    expect(screen.queryByText(/cross-encoder/i)).not.toBeInTheDocument()
  })

  it('shows the copilot memory and usage cards in Settings (stored data, no model call)', async () => {
    renderWithProviders(<SettingsPage />, { client: offClient() })
    expect(await screen.findByText('Copilot usage')).toBeInTheDocument()
    expect(await screen.findByText('Invoices go out on the 1st')).toBeInTheDocument()
    expect(screen.getByText('Disabled')).toBeInTheDocument()
  })
})

describe('Settings "Check again"', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('asks the backend for a fresh check (refresh=true) and shows the new state', async () => {
    useAuthStore.setState({ token: 't', user: { id: 'u1', name: 'Ada', email: 'ada@example.com', currency: 'USD', timezone: 'UTC', hourlyRate: 90 } as User })
    const statusCalls: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      const u = new URL(url, 'http://x')
      const path = u.pathname.replace(/^\/api/, '')
      if (path === '/ai/status') {
        statusCalls.push(u.search)
        return json(u.searchParams.get('refresh') === 'true' ? { enabled: true, providers: ['claude'], primary: 'claude' } : AI_DISABLED_STATUS)
      }
      if (path === '/ai/usage') return json(USAGE)
      return json([])
    })
    const client = makeQueryClient()
    client.setQueryData(qk.aiStatus, AI_DISABLED_STATUS)
    renderWithProviders(<SettingsPage />, { client })
    expect(screen.getByText('Disabled')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /check again/i }))
    await waitFor(() => expect(screen.getByText('Enabled')).toBeInTheDocument())
    expect(statusCalls).toContain('?refresh=true')
  })
})

/** The header row of each `const header = [...]` in the real export service, in order (prospects, tasks). */
function backendExportHeaders(): string[][] {
  return [...exportServiceSource.matchAll(/const header = \[([^\]]+)\]/g)].map((m) => [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]))
}

describe('mock server CSV export', () => {
  afterEach(() => {
    vi.resetModules()
  })

  it('has the same columns as the real export, so an exported file maps the same way on import', async () => {
    const [prospectHeader, taskHeader] = backendExportHeaders()
    expect(prospectHeader).toContain('Lead score')
    expect(taskHeader).toContain('Repeats')
    const { mockFetch } = await import('@/mocks/server')
    const auth = { headers: { Authorization: 'Bearer mock-token' } }
    for (const [entity, header] of [['prospects', prospectHeader], ['tasks', taskHeader]] as const) {
      const text = await (await mockFetch(`/api/export/${entity}`, auth)).text()
      const lines = text.replace(/^﻿/, '').split('\r\n')
      expect(lines[0].split(','), entity).toEqual(header)
    }
    // Lists are written "a; b" and quoted, as the backend writes them.
    const prospects = await (await mockFetch('/api/export/prospects', auth)).text()
    expect(prospects).toMatch(/"[a-z-]+; [a-z-]+/)
  }, 20_000)
})
