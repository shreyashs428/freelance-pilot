// Round 11: dragging a card on a filtered board must not reshuffle the cards the filter hides.
import { QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PipelineBoard } from '@/features/prospects/pipeline-board'
import { TaskBoard } from '@/features/tasks/task-board'
import { makeQueryClient } from '@/test/utils'
import type { Prospect, Task } from '@/types'
import { movedPositions, type KanbanMove, type KanbanProps } from './kanban'

let board: KanbanProps<{ id: string }, string> | null = null
vi.mock('./kanban', async (importOriginal) => {
  const real = await importOriginal<typeof import('./kanban')>()
  return {
    ...real,
    Kanban: (props: KanbanProps<{ id: string }, string>) => {
      board = props
      return null
    },
  }
})

const sent: unknown[] = []
afterEach(() => {
  sent.length = 0
  board = null
  vi.unstubAllGlobals()
})
function stubApi() {
  vi.stubGlobal('fetch', (_url: string, init: RequestInit = {}) => {
    if (init.method === 'POST') sent.push(JSON.parse(String(init.body)))
    return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
  })
}

const t = (id: string, status: Task['status'], position: number) => ({ id, title: id, status, position, completedAt: null, estimateMinutes: null, tags: [] }) as unknown as Task

describe('movedPositions', () => {
  const pos: Record<string, number> = { a: 0, b: 1, c: 2, d: 3, x: 10 }
  const of = (id: string) => pos[id]

  it('places only the moved card, between its new neighbours', () => {
    // Visible: b and d (a and c are filtered out). Move d above b, then b below d.
    expect([...movedPositions({ todo: ['d', 'b'] }, 'todo', 'd', of)]).toEqual([['d', 0]])
    expect([...movedPositions({ todo: ['d', 'b'] }, 'todo', 'b', of)]).toEqual([['b', 4]])
    expect([...movedPositions({ todo: ['b', 'x', 'd'] }, 'todo', 'x', of)]).toEqual([['x', 2]])
    expect([...movedPositions({ done: ['x'] }, 'done', 'x', of)]).toEqual([['x', 10]])
  })

  it('numbers the visible column from its lowest position when the neighbours leave no room', () => {
    const tied = (id: string) => ({ p: 5, q: 5, m: 9 })[id]!
    expect([...movedPositions({ todo: ['p', 'm', 'q'] }, 'todo', 'm', tied)]).toEqual([
      ['p', 5],
      ['m', 6],
      ['q', 7],
    ])
  })
})

describe('board moves', () => {
  it('a task dragged on a filtered board keeps the hidden tasks in place', async () => {
    stubApi()
    // Full todo column: a0 b1 c2 d3, done: e0 f1. The filter shows b, d and f.
    const visible = [t('b', 'todo', 1), t('d', 'todo', 3), t('f', 'done', 1)]
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <TaskBoard tasks={visible} filters={{ priority: 'high' }} />
      </QueryClientProvider>,
    )
    const move: KanbanMove<Task, Task['status']> = { item: visible[1], from: 'todo', to: 'done', next: { todo: ['b'], in_progress: [], review: [], done: ['d', 'f'] } as never }
    board!.onMove(move as never)
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    // Only d changes: into done just above f (position 1), not "0, 1" for d and f (which would move f above e).
    expect(sent[0]).toEqual({ items: [{ id: 'd', status: 'done', position: 0 }] })
  })

  it('a deal dragged on a searched pipeline keeps the other deals in place', async () => {
    stubApi()
    const p = (id: string, stage: Prospect['stage'], position: number) => ({ id, name: id, company: null, stage, position, value: 0, probability: 10 }) as unknown as Prospect
    const visible = [p('m', 'lead', 4), p('n', 'lead', 8), p('o', 'contacted', 2)]
    render(
      <MemoryRouter>
        <QueryClientProvider client={makeQueryClient()}>
          <PipelineBoard prospects={visible} filters={{ q: 'acme' }} />
        </QueryClientProvider>
      </MemoryRouter>,
    )
    board!.onMove({ item: visible[1], from: 'lead', to: 'lead', next: { lead: ['n', 'm'], contacted: ['o'] } } as never)
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({ items: [{ id: 'n', stage: 'lead', position: 3 }] })
  })
})
