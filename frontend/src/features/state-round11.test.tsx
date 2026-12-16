// Round 11 (bug round 6): client state and data flow – cache invalidation, undo, optimistic updates,
// error states, focus mode and the command palette.
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { MotionConfig } from 'motion/react'
import type { ReactNode } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CommandPalette } from '@/app/command-palette'
import { GlobalHotkeys } from '@/app/global-hotkeys'
import { useCalendar } from '@/features/calendar/hooks'
import { useDashboard } from '@/features/dashboard/dashboard-page'
import FollowUpsPage from '@/features/follow-ups/follow-ups-page'
import { FocusLayer } from '@/features/focus/focus-mode'
import { useFocusStore } from '@/features/focus/focus-store'
import ProjectDetailPage from '@/features/projects/project-detail-page'
import ProjectsPage from '@/features/projects/projects-page'
import { useProspect } from '@/features/prospects/hooks'
import { useDeleteTasks, useTask, useTasks, useUpdateTask } from '@/features/tasks/hooks'
import { useCreateView } from '@/features/views/hooks'
import { invalidateScopes } from '@/lib/query-client'
import { qk, SCOPES } from '@/lib/query-keys'
import { toolInvalidations } from '@/lib/tools'
import { flushPendingDeletes, useHiddenStore } from '@/lib/undo'
import { useUiStore } from '@/stores/ui'
import { makeQueryClient } from '@/test/utils'
import type { CalendarItem, CalendarView, DashboardData, ProspectDetail, SavedView, Task, TaskDetail } from '@/types'

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
const never = () => new Promise<Response>(() => {})

function task(id: string, over: Partial<Task> = {}): Task {
  return {
    id, title: `Task ${id}`, description: null, status: 'todo', priority: 'medium', dueDate: null, estimateMinutes: null, projectId: null, prospectId: null, parentId: null,
    tags: [], position: 0, completedAt: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', projectName: null, prospectName: null,
    subtaskCount: 0, subtaskDoneCount: 0, trackedMinutes: 0, recurrence: null, recurrenceLabel: null, nextOccurrence: null, ...over,
  }
}

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="always">
        <MemoryRouter>{children}</MemoryRouter>
      </MotionConfig>
    </QueryClientProvider>
  )
}

afterEach(() => {
  flushPendingDeletes()
  useHiddenStore.setState({ hidden: { task: [], follow_up: [], time_entry: [] } })
  useFocusStore.getState().stop()
  useUiStore.setState({ paletteOpen: false, taskId: null, create: null })
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('what a write refreshes', () => {
  it('a copilot merge of two prospects refreshes the pipeline and everything that moved', () => {
    const scopes = toolInvalidations('merge_prospects')
    for (const s of ['prospects', 'prospect', 'follow-ups', 'tasks', 'projects', 'invoices', 'knowledge']) expect(scopes).toContain(s)
  })

  it('refreshes the views that copy names or lose records when a prospect, project or task changes', () => {
    // Deleting a prospect deletes its follow-ups and unlinks tasks, projects and docs; names are copied onto them.
    for (const s of ['follow-ups', 'tasks', 'task', 'projects', 'project', 'unbilled', 'knowledge']) expect(SCOPES.prospects).toContain(s)
    // Task.projectName, TimeEntry.projectName, the running timer's project.
    for (const s of ['tasks', 'task', 'time-entries', 'timer', 'knowledge']) expect(SCOPES.projects).toContain(s)
    // TimeEntry.taskTitle and the running timer's task; unbilled time is priced through the task's project.
    for (const s of ['time-entries', 'timer', 'unbilled']) expect(SCOPES.tasks).toContain(s)
  })

  it('remembering something or editing a document does not regenerate the daily briefing', () => {
    const qc = makeQueryClient()
    qc.setQueryData(qk.briefing, { greeting: 'Hi', summary: '', focus: [], warnings: [] })
    qc.setQueryData(qk.aiStatus, { enabled: true })
    qc.setQueryData(qk.memories, [])
    qc.setQueryData(qk.ragStats, { chunks: 1 })
    invalidateScopes(qc, toolInvalidations('remember'))
    invalidateScopes(qc, SCOPES.knowledge)
    expect(qc.getQueryState(qk.briefing)?.isInvalidated).toBe(false)
    expect(qc.getQueryState(qk.aiStatus)?.isInvalidated).toBe(false)
    expect(qc.getQueryState(qk.memories)?.isInvalidated).toBe(true)
    expect(qc.getQueryState(qk.ragStats)?.isInvalidated).toBe(true)
  })
})

describe('undoable deletes', () => {
  it('a deleted task does not come back between the delete and the refetch', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => {
      calls.push(`${init.method ?? 'GET'} ${url}`)
      return init.method === 'DELETE' ? json({ ok: true }) : never()
    })
    const qc = makeQueryClient()
    qc.setQueryData(qk.tasks({}), [task('a'), task('b')])
    const { result } = renderHook(() => ({ list: useTasks({}), del: useDeleteTasks() }), { wrapper: wrapper(qc) })
    expect(result.current.list.data?.map((t) => t.id)).toEqual(['a', 'b'])
    act(() => result.current.del(['a']))
    expect(result.current.list.data?.map((t) => t.id)).toEqual(['b'])
    act(() => flushPendingDeletes())
    await waitFor(() => expect(useHiddenStore.getState().hidden.task).toEqual([]))
    expect(calls.some((c) => c.startsWith('DELETE') && c.endsWith('/tasks/a'))).toBe(true)
    // The list refetch never answers here: the row must stay gone anyway.
    expect(result.current.list.data?.map((t) => t.id)).toEqual(['b'])
  })

  it('tasks waiting out their undo window are hidden on the dashboard, prospect pages, subtasks and the calendar', () => {
    const qc = makeQueryClient()
    qc.setQueryData<DashboardData>(qk.dashboard, { todayTasks: [task('t1'), task('t2')] } as DashboardData)
    qc.setQueryData<ProspectDetail>(qk.prospect('p1'), { id: 'p1', tasks: [task('t1'), task('t2')], followUps: [] } as unknown as ProspectDetail)
    qc.setQueryData<TaskDetail>(qk.task('parent'), { ...task('parent'), subtaskCount: 2, subtasks: [task('t1', { parentId: 'parent' }), task('t2', { parentId: 'parent' })] } as TaskDetail)
    const item = (type: CalendarItem['type'], entityId: string) => ({ id: `${type}:${entityId}`, type, entityId, title: entityId, date: '2026-12-16' }) as CalendarItem
    qc.setQueryData<CalendarView>(qk.calendar('2026-12-14', '2026-12-20'), { from: '2026-12-14', to: '2026-12-20', today: '2026-12-16', items: [item('task', 't1'), item('task', 't2'), item('follow_up', 'f1')] } as CalendarView)
    const { result } = renderHook(
      () => ({ dash: useDashboard(), prospect: useProspect('p1'), parent: useTask('parent'), cal: useCalendar('2026-12-14', '2026-12-20') }),
      { wrapper: wrapper(qc) },
    )
    act(() => {
      useHiddenStore.getState().hide('task', ['t1'])
      useHiddenStore.getState().hide('follow_up', ['f1'])
    })
    expect(result.current.dash.data?.todayTasks.map((t) => t.id)).toEqual(['t2'])
    expect(result.current.prospect.data?.tasks.map((t) => t.id)).toEqual(['t2'])
    expect(result.current.parent.data?.subtasks?.map((t) => t.id)).toEqual(['t2'])
    expect(result.current.parent.data?.subtaskCount).toBe(1)
    expect(result.current.cal.data?.items.map((i) => i.id)).toEqual(['task:t2'])
  })
})

describe('optimistic task updates', () => {
  it('ticking a task on a prospect page shows at once', async () => {
    vi.stubGlobal('fetch', () => never())
    const qc = makeQueryClient()
    qc.setQueryData<ProspectDetail>(qk.prospect('p1'), { id: 'p1', tasks: [task('t1', { prospectId: 'p1' })], followUps: [] } as unknown as ProspectDetail)
    const { result } = renderHook(() => useUpdateTask(), { wrapper: wrapper(qc) })
    act(() => result.current.mutate({ id: 't1', patch: { status: 'done' } }))
    await waitFor(() => expect(qc.getQueryData<ProspectDetail>(qk.prospect('p1'))?.tasks[0].status).toBe('done'))
    expect(qc.getQueryData<ProspectDetail>(qk.prospect('p1'))?.tasks[0].completedAt).not.toBeNull()
  })
})

describe('saved views', () => {
  it('saving a view before the list has loaded does not pass the new view off as the whole list', async () => {
    const view: SavedView = { id: 'v2', scope: 'tasks', name: 'Urgent', filters: { priority: 'urgent' }, position: 1, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' } as SavedView
    vi.stubGlobal('fetch', (_url: string, init: RequestInit = {}) => (init.method === 'POST' ? json(view, 201) : never()))
    const qc = makeQueryClient()
    const { result } = renderHook(() => useCreateView('tasks'), { wrapper: wrapper(qc) })
    await act(() => result.current.mutateAsync({ name: 'Urgent', filters: { priority: 'urgent' } }))
    expect(qc.getQueryData(qk.views('tasks'))).toBeUndefined()
  })
})

describe('error states', () => {
  const failing = (status = 500) => vi.stubGlobal('fetch', () => json({ message: 'Database unavailable' }, status))

  it('the follow-ups page says it could not load them instead of "no follow-ups yet"', async () => {
    failing()
    render(<FollowUpsPage />, { wrapper: wrapper(makeQueryClient()) })
    expect(await screen.findByText('Couldn’t load your follow-ups')).toBeInTheDocument()
    expect(screen.queryByText(/no follow-ups yet/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
  })

  it('the projects page says it could not load them instead of "no projects yet"', async () => {
    failing()
    render(<ProjectsPage />, { wrapper: wrapper(makeQueryClient()) })
    expect(await screen.findByText('Couldn’t load your projects')).toBeInTheDocument()
    expect(screen.queryByText(/no projects yet/i)).not.toBeInTheDocument()
  })

  const detail = (client: QueryClient) =>
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/projects/pr1']}>
          <Routes>
            <Route path="/projects/:id" element={<ProjectDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

  it('a project page that failed to load is not "not found"', async () => {
    failing(500)
    detail(makeQueryClient())
    expect(await screen.findByText('Couldn’t load this project')).toBeInTheDocument()
    expect(screen.queryByText('Project not found')).not.toBeInTheDocument()
  })

  it('a project that does not exist is still "not found"', async () => {
    failing(404)
    detail(makeQueryClient())
    expect(await screen.findByText('Project not found')).toBeInTheDocument()
  })
})

describe('focus mode', () => {
  const MIN = 60_000

  it('a focus round that ended while the app was closed stops its timer when the round ended', async () => {
    const now = Date.now()
    const started = now - 3 * 60 * MIN
    const calls: { method: string; url: string; body?: unknown }[] = []
    const entry = { id: 'e1', description: null, taskId: 't1', taskTitle: 'Write spec', projectId: null, projectName: null, startedAt: new Date(started).toISOString(), endedAt: null, minutes: 0, billable: true, invoiceId: null, invoiceNumber: null, createdAt: new Date(started).toISOString() }
    vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET'
      calls.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : undefined })
      if (url.endsWith('/time-entries/running')) return json(entry)
      if (url.endsWith('/time-entries/stop')) return json({ ...entry, endedAt: new Date().toISOString(), minutes: 180 })
      if (method === 'PATCH' && url.endsWith('/time-entries/e1')) return json({ ...entry, ...(calls.at(-1)!.body as object), minutes: 25 })
      return never()
    })
    useFocusStore.setState({
      session: { taskId: 't1', title: 'Write spec', projectId: null, phase: 'focus', rounds: 0, durationMs: 25 * MIN, startedAt: started, elapsedBeforeMs: 0, settings: { focusMinutes: 25, breakMinutes: 5, longBreakMinutes: 15, roundsBeforeLongBreak: 4 } },
      expanded: false,
    })
    render(<FocusLayer />, { wrapper: wrapper(makeQueryClient()) })
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    expect(calls.filter((c) => c.url.endsWith('/time-entries/stop'))).toHaveLength(1)
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ endedAt: new Date(started + 25 * MIN).toISOString() })
    expect(useFocusStore.getState().session?.phase).toBe('break')
  })

  it('the open focus view is a real modal: shortcuts cannot open a dialog behind it, Escape minimises it', async () => {
    vi.stubGlobal('fetch', (url: string) => (url.endsWith('/time-entries/running') ? json(null) : never()))
    useFocusStore.getState().start({ taskId: null, title: 'Deep work' })
    render(
      <>
        <GlobalHotkeys />
        <FocusLayer />
      </>,
      { wrapper: wrapper(makeQueryClient()) },
    )
    const overlay = screen.getByRole('dialog', { name: 'Focus mode' })
    expect(overlay).toHaveAttribute('data-focus-trap')
    fireEvent.keyDown(document.body, { key: 'n' })
    expect(useUiStore.getState().create).toBeNull()
    fireEvent.keyDown(overlay, { key: ' ' })
    expect(useFocusStore.getState().session?.startedAt).toBeNull()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await waitFor(() => expect(useFocusStore.getState().expanded).toBe(false))
    expect(useFocusStore.getState().session).not.toBeNull()
  })

  it('the command palette opens a running focus session instead of replacing it', async () => {
    vi.stubGlobal('fetch', (url: string) => (url.endsWith('/time-entries/running') ? json(null) : never()))
    useFocusStore.getState().start({ taskId: 't9', title: 'Client deck', projectId: null })
    useFocusStore.setState((s) => ({ expanded: false, session: s.session && { ...s.session, rounds: 2 } }))
    useUiStore.setState({ paletteOpen: true })
    render(<CommandPalette />, { wrapper: wrapper(makeQueryClient()) })
    fireEvent.click(await screen.findByRole('option', { name: /focus session/i }))
    expect(useFocusStore.getState().session).toMatchObject({ taskId: 't9', title: 'Client deck', rounds: 2 })
    expect(useFocusStore.getState().expanded).toBe(true)
  })
})
