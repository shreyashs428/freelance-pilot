import { Columns3, List, Plus } from 'lucide-react'
import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Page, PageHeader } from '@/components/page'
import { ImportExportMenu } from '@/features/import-export/import-export-menu'
import { Button, Switch, Tabs } from '@/components/ui'
import { useDebounce } from '@/hooks/use-debounce'
import { useUiStore } from '@/stores/ui'
import { useTasks } from './hooks'
import { QuickAdd } from './quick-add'
import { TaskBoard } from './task-board'
import { TaskFiltersBar, toApiFilters, type TaskFilterState } from './task-filters'
import { TaskList } from './task-list'
import { SavedViewsBar } from '@/features/views/saved-views-bar'

type View = 'board' | 'list'

export default function TasksPage() {
  const [params, setParams] = useSearchParams()
  const view: View = params.get('view') === 'list' ? 'list' : 'board'
  const showDone = params.get('done') !== '0'
  const filters: TaskFilterState = {
    q: params.get('q') ?? '',
    priority: params.get('priority') ?? '',
    projectId: params.get('projectId') ?? '',
    prospectId: params.get('prospectId') ?? '',
    due: params.get('due') ?? '',
    tag: params.get('tag') ?? '',
    recurring: params.get('recurring') ?? '',
  }
  const q = useDebounce(filters.q.trim(), 250)
  const apiFilters = useMemo(
    () => ({ ...toApiFilters(filters, q), includeDone: view === 'board' ? true : showDone }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [q, filters.priority, filters.projectId, filters.prospectId, filters.due, filters.tag, filters.recurring, view, showDone],
  )
  const tasks = useTasks(apiFilters)
  const openCreate = useUiStore((s) => s.openCreate)

  const update = (patch: Record<string, string>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        for (const [k, v] of Object.entries(patch)) {
          if (v) next.set(k, v)
          else next.delete(k)
        }
        return next
      },
      { replace: true },
    )

  const openCount = (tasks.data ?? []).filter((t) => t.status !== 'done').length

  return (
    <Page title="Tasks" wide>
      <PageHeader
        title="Tasks"
        description={tasks.data ? `${openCount} open · ${(tasks.data ?? []).length - openCount} done` : 'Plan, prioritise and ship.'}
        actions={
          <>
            <Tabs
              label="View"
              value={view}
              onChange={(v) => update({ view: v === 'board' ? '' : v })}
              items={[
                { value: 'board', label: 'Board', icon: <Columns3 /> },
                { value: 'list', label: 'List', icon: <List /> },
              ]}
            />
            <ImportExportMenu entity="tasks" />
            <Button variant="primary" leftIcon={<Plus />} onClick={() => openCreate('task')}>
              New task
            </Button>
          </>
        }
      />
      <div className="mb-4 space-y-3">
        <SavedViewsBar scope="tasks" />
        <QuickAdd defaults={filters.projectId ? { projectId: filters.projectId } : undefined} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TaskFiltersBar value={filters} onChange={(p) => update(p as Record<string, string>)} />
          {view === 'list' && (
            <label className="flex items-center gap-2 text-[13px] text-fg-muted">
              <Switch checked={showDone} onChange={(c) => update({ done: c ? '' : '0' })} label="Show completed tasks" />
              Show completed
            </label>
          )}
        </div>
      </div>
      {tasks.isError ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 text-sm text-rose-600 dark:text-rose-400">
          Couldn’t load tasks. <button className="underline" onClick={() => tasks.refetch()}>Try again</button>
        </p>
      ) : view === 'board' ? (
        <TaskBoard tasks={tasks.data ?? []} filters={apiFilters} loading={tasks.isLoading} />
      ) : (
        <TaskList tasks={tasks.data ?? []} loading={tasks.isLoading} onTag={(tag) => update({ tag })} />
      )}
    </Page>
  )
}
