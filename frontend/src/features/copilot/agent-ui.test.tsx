import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextActionsCard } from '@/features/dashboard/next-actions-card'
import { MemoryCard } from '@/features/settings/memory-card'
import { qk } from '@/lib/query-keys'
import { makeQueryClient, renderWithProviders } from '@/test/utils'
import type { Memory, NextActions, RunStats } from '@/types'
import { createAssistantMessage } from './chat-reducer'
import { useChatStore } from './chat-store'
import { MessageActions } from './message-actions'
import { PlanCard } from './plan-card'
import { RunDetails } from './run-details'
import { runSummary } from './run-summary'

const RUN: RunStats = {
  provider: 'claude',
  model: 'claude-x',
  steps: 3,
  inputTokens: 1500,
  outputTokens: 330,
  cacheReadTokens: 1000,
  latencyMs: 2400,
  firstTokenMs: 640,
  toolsOffered: 14,
  toolSelection: 'auto',
  tools: [
    { id: 'a', name: 'list_tasks', ok: true, ms: 40 },
    { id: 'b', name: 'get_task', ok: false, ms: 12 },
  ],
  retrieval: { searches: 2, cacheHits: 1, ms: 80 },
  guardrails: { flagged: 1, blocked: 1, signals: ['override'] },
  memory: { used: 2, saved: 1 },
  plan: true,
  outcome: 'ok',
}

describe('PlanCard', () => {
  it('shows progress and step states', () => {
    renderWithProviders(
      <PlanCard
        streaming
        steps={[
          { id: 's1', title: 'Check unbilled time', status: 'done' },
          { id: 's2', title: 'Create the invoice', status: 'in_progress' },
          { id: 's3', title: 'Email the client', status: 'skipped' },
          { id: 's4', title: 'Log the activity', status: 'pending' },
        ]}
      />,
    )
    const plan = screen.getByRole('region', { name: 'Plan' })
    expect(within(plan).getByText('2/4')).toBeInTheDocument()
    expect(within(plan).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
    expect(within(plan).getByText('(in progress)')).toBeInTheDocument()
  })
})

describe('RunDetails', () => {
  it('summarises and details a run', () => {
    expect(runSummary(RUN)).toBe('Claude · 2.4 s · 1,830 tokens')
    renderWithProviders(<RunDetails run={RUN} />)
    expect(screen.getByText(/first token 640 ms/)).toBeInTheDocument()
    expect(screen.getByText(/1,000 cached/)).toBeInTheDocument()
    expect(screen.getByText(/1 from cache/)).toBeInTheDocument()
    expect(screen.getByText(/1 suspicious text fenced/)).toBeInTheDocument()
    expect(screen.getByText(/1 unsafe action blocked/)).toBeInTheDocument()
    const timings = screen.getByRole('list', { name: 'Tool timings' })
    expect(within(timings).getAllByRole('listitem')).toHaveLength(2)
  })
})

describe('MessageActions', () => {
  beforeEach(() => useChatStore.getState().reset())

  it('toggles the run details panel and hides feedback until the message is stored', () => {
    const m = { ...createAssistantMessage('x'), content: 'Hello', streaming: false, run: RUN }
    const { rerender } = renderWithProviders(<MessageActions m={m} />)
    expect(screen.queryByRole('button', { name: 'Good answer' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /show run details/i }))
    expect(screen.getByLabelText('Run details')).toBeInTheDocument()
    rerender(<MessageActions m={{ ...m, serverId: 'srv', feedback: 'up' }} />)
    expect(screen.getByRole('button', { name: 'Good answer' })).toHaveAttribute('aria-pressed', 'true')
  })
})

const ACTIONS: NextActions = {
  generatedAt: '2026-12-16T10:00:00Z',
  items: [
    {
      id: 'chase_invoice:i1',
      kind: 'chase_invoice',
      priority: 'high',
      score: 90,
      title: 'Chase INV-2026-0003 (Acme)',
      reason: '9 days overdue',
      entity: { type: 'invoice', id: 'i1', name: 'INV-2026-0003' },
      href: '/invoices/i1',
      prompt: 'Draft a payment reminder for INV-2026-0003.',
    },
    {
      id: 'revive_cold_deal:p1',
      kind: 'revive_cold_deal',
      priority: 'medium',
      score: 55,
      title: 'Re-engage Jane',
      reason: 'proposal · no contact for 15 days',
      entity: { type: 'prospect', id: 'p1', name: 'Jane' },
      href: '/prospects/p1',
      prompt: 'Draft a check-in to Jane.',
    },
  ],
}

describe('NextActionsCard', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('offline')))))
  afterEach(() => vi.unstubAllGlobals())

  it('lists ranked actions without AI (no copilot buttons)', () => {
    const client = makeQueryClient()
    client.setQueryData([...qk.nextActions, 6], ACTIONS)
    renderWithProviders(<NextActionsCard ai={false} />, { client })
    const list = screen.getByRole('list', { name: 'Next best actions' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'Chase INV-2026-0003 (Acme)' })).toHaveAttribute('href', '/invoices/i1')
    expect(screen.getByText('High')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /ask copilot/i })).not.toBeInTheDocument()
  })

  it('hands an action to the copilot with its record as context', () => {
    const client = makeQueryClient()
    client.setQueryData([...qk.nextActions, 6], ACTIONS)
    const send = vi.spyOn(useChatStore.getState(), 'send').mockResolvedValue()
    useChatStore.setState({ send })
    renderWithProviders(<NextActionsCard ai />, { client })
    fireEvent.click(screen.getByRole('button', { name: 'Ask Copilot: Re-engage Jane' }))
    expect(send).toHaveBeenCalledWith('Draft a check-in to Jane.', { page: '/prospects/p1', entityType: 'prospect', entityId: 'p1' })
  })

  it('shows an all-clear state', () => {
    const client = makeQueryClient()
    client.setQueryData([...qk.nextActions, 6], { generatedAt: '', items: [] })
    renderWithProviders(<NextActionsCard ai />, { client })
    expect(screen.getByText(/all caught up/i)).toBeInTheDocument()
  })
})

describe('MemoryCard', () => {
  const fetchMock = vi.fn<typeof fetch>()
  beforeEach(() => vi.stubGlobal('fetch', fetchMock))
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchMock.mockReset()
  })

  const memories: Memory[] = [
    { id: 'm1', content: 'Keep emails short', category: 'style', source: 'user', pinned: true, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' },
    { id: 'm2', content: 'Acme pays late', category: 'client', source: 'agent', pinned: false, createdAt: '2026-12-02T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z' },
  ]

  it('lists memories and adds a new one', async () => {
    const client = makeQueryClient()
    client.setQueryData(qk.memories, memories)
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ...memories[0], id: 'm3', content: 'I invoice on the 1st', created: true }), { status: 201 }))
    renderWithProviders(<MemoryCard />, { client })
    expect(screen.getByText('Keep emails short')).toBeInTheDocument()
    expect(screen.getByText(/Learned by copilot/)).toBeInTheDocument()
    expect(screen.getByText('Pinned')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('New memory'), { target: { value: 'I invoice on the 1st' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toContain('/ai/memories')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ content: 'I invoice on the 1st', category: 'preference' })
  })

  it('forgets a memory optimistically', async () => {
    const client = makeQueryClient()
    client.setQueryData(qk.memories, memories)
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    renderWithProviders(<MemoryCard />, { client })
    fireEvent.click(screen.getByRole('button', { name: 'Forget memory: Acme pays late' }))
    await waitFor(() => expect(screen.queryByText('Acme pays late')).not.toBeInTheDocument())
    expect(fetchMock.mock.calls.some(([u, i]) => String(u).endsWith('/ai/memories/m2') && i?.method === 'DELETE')).toBe(true)
  })
})
