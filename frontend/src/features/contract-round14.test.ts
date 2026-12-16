// Round 14: the frontend and its mock server send and answer what the real backend does.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { contextFor } from '@/features/copilot/use-copilot-context'
import { sampleText } from '@/features/import-export/hooks'

const UUID = '3f2b8c1e-4d5a-4b6c-9e7f-0a1b2c3d4e5f'
const auth = { headers: { Authorization: 'Bearer mock-token' } }

describe('copilot page context', () => {
  it('sends the entity of a real detail page or task drawer', () => {
    expect(contextFor(`/prospects/${UUID}`, null)).toEqual({ page: `/prospects/${UUID}`, entityType: 'prospect', entityId: UUID })
    expect(contextFor('/tasks', UUID)).toEqual({ page: '/tasks', entityType: 'task', entityId: UUID })
  })

  it('leaves out an id the backend would refuse, so a stale link does not break every chat turn', () => {
    expect(contextFor('/prospects/abc', null)).toEqual({ page: '/prospects/abc' })
    expect(contextFor('/tasks', 'not-a-task')).toEqual({ page: '/tasks' })
    expect(contextFor(`/projects/${'x'.repeat(400)}`, null).page).toHaveLength(300)
  })
})

describe('import mapping samples', () => {
  it('shows a repeat rule in words instead of [object Object]', () => {
    expect(sampleText({ freq: 'weekly', interval: 2, weekdays: [1, 4], until: null })).toBe('Every 2 weeks on Mon, Thu')
    expect(sampleText(['a', 'b'])).toBe('a, b')
    expect(sampleText(1200)).toBe('1200')
  })
})

describe('mock server', () => {
  afterEach(() => {
    vi.resetModules()
  })

  it('with AI off, answers 503 only on routes that call a model, like the real backend', async () => {
    localStorage.setItem('fp-mock-ai', 'off')
    vi.resetModules()
    const { mockFetch } = await import('@/mocks/server')
    for (const path of ['/ai/conversations', '/ai/usage', '/ai/memories', '/ai/rag/stats']) {
      expect((await mockFetch(`/api${path}`, auth)).status, path).toBe(200)
    }
    const search = await mockFetch('/api/ai/rag/search', { ...auth, method: 'POST', body: JSON.stringify({ query: 'rate card' }) })
    expect(search.status).toBe(200)
    for (const path of ['/ai/briefing', '/ai/draft-email', '/ai/chat']) {
      const res = await mockFetch(`/api${path}`, { ...auth, method: 'POST', body: '{}' })
      expect(res.status, path).toBe(503)
      expect(await res.json()).toMatchObject({ error: 'AI_DISABLED' })
    }
  }, 20_000)

  it('links an overdue-task next action to that task, as the backend does', async () => {
    const { mockFetch } = await import('@/mocks/server')
    const res = (await (await mockFetch('/api/dashboard/next-actions?limit=12', auth)).json()) as { items: { kind: string; href: string; entity: { id: string } | null }[] }
    const overdue = res.items.filter((a) => a.kind === 'overdue_task')
    expect(overdue.length).toBeGreaterThan(0)
    for (const a of overdue) expect(a.href).toBe(`/tasks?task=${a.entity!.id}`)
  }, 20_000)

  it('keeps the status and priority of imported tasks', async () => {
    const { mockFetch } = await import('@/mocks/server')
    const csv = 'Title,Status,Priority\nShip it,done,urgent\n'
    const res = await mockFetch('/api/import/tasks', { ...auth, method: 'POST', body: JSON.stringify({ csv }) })
    expect(res.status).toBe(200)
    const tasks = (await (await mockFetch('/api/tasks?includeDone=true', auth)).json()) as { title: string; status: string; priority: string; completedAt: string | null }[]
    expect(tasks.find((t) => t.title === 'Ship it')).toMatchObject({ status: 'done', priority: 'urgent', completedAt: expect.any(String) })
  }, 20_000)
})
