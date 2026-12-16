import { ArrowDown, ArrowUp, CalendarDays, CheckCheck, ChevronRight, CircleDot, Flag, FolderKanban, Keyboard, Repeat, Trash2, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Checkbox, CheckCircle, DropdownMenu, EmptyState, Kbd, Skeleton, Tooltip } from '@/components/ui'
import { useProjects } from '@/features/projects/hooks'
import { useHotkeys } from '@/hooks/use-hotkeys'
import { PRIORITY_META, STATUS_META } from '@/lib/constants'
import { addDays, formatDuration, startOfWeek, toISODate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/stores/ui'
import { TASK_PRIORITIES, TASK_STATUSES, type Task, type TaskPriority, type TaskStatus } from '@/types'
import { ListChecks } from 'lucide-react'
import { useBulkUpdateTasks, useDeleteTasks, useToggleTaskDone } from './hooks'
import { DueLabel, PriorityBadge } from './task-badges'

type SortKey = 'position' | 'title' | 'priority' | 'dueDate' | 'project'

function compare(a: Task, b: Task, key: SortKey) {
  switch (key) {
    case 'title':
      return a.title.localeCompare(b.title)
    case 'priority':
      return PRIORITY_META[a.priority].rank - PRIORITY_META[b.priority].rank
    case 'dueDate':
      return (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999')
    case 'project':
      return (a.projectName ?? '~').localeCompare(b.projectName ?? '~')
    default:
      return a.position - b.position
  }
}

function SortHeader({ label, k, sort, setSort, className }: { label: string; k: SortKey; sort: { key: SortKey; dir: 1 | -1 }; setSort: (s: { key: SortKey; dir: 1 | -1 }) => void; className?: string }) {
  const active = sort.key === k
  return (
    <button
      type="button"
      onClick={() => setSort({ key: k, dir: active ? (sort.dir === 1 ? -1 : 1) : 1 })}
      className={cn('inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider hover:text-fg', active ? 'text-fg' : 'text-fg-subtle', className)}
      aria-label={`Sort by ${label}`}
    >
      {label}
      {active && (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
    </button>
  )
}

/** Due-date shortcuts for the bulk bar, as local dates. */
function duePresets(now = new Date()) {
  const nextMonday = addDays(startOfWeek(now), 7)
  return [
    { label: 'Today', value: toISODate(now) },
    { label: 'Tomorrow', value: toISODate(addDays(now, 1)) },
    { label: 'Next week (Mon)', value: toISODate(nextMonday) },
    { label: 'In two weeks', value: toISODate(addDays(now, 14)) },
  ]
}

export function TaskList({ tasks, loading, onTag }: { tasks: Task[]; loading?: boolean; onTag?: (tag: string) => void }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'position', dir: 1 })
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [collapsed, setCollapsed] = useState<Set<TaskStatus>>(new Set())
  const [cursor, setCursor] = useState<string | null>(null)
  const openTask = useUiStore((s) => s.openTask)
  const toggle = useToggleTaskDone()
  const bulkUpdate = useBulkUpdateTasks()
  const deleteTasks = useDeleteTasks()
  const projects = useProjects()
  const listRef = useRef<HTMLDivElement>(null)
  const bulkBusy = bulkUpdate.isPending

  const groups = useMemo(() => {
    const sorted = [...tasks].sort((a, b) => compare(a, b, sort.key) * sort.dir)
    return TASK_STATUSES.map((status) => ({ status, items: sorted.filter((t) => t.status === status) })).filter((g) => g.items.length > 0)
  }, [tasks, sort])

  const visibleIds = tasks.map((t) => t.id)
  const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id))
  const selectedIds = [...selected].filter((id) => visibleIds.includes(id))

  const toggleSel = (id: string) =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  const runBulk = (label: string, patch: Parameters<typeof bulkUpdate.mutate>[0]['patch']) =>
    bulkUpdate.mutate({ ids: selectedIds, patch, label }, { onSuccess: () => setSelected(new Set()) })
  const deleteSelected = (ids = selectedIds) => {
    deleteTasks(ids)
    setSelected(new Set())
  }

  // Keyboard-first: j/k move, x select, Enter open, e complete, Delete removes, Esc clears.
  const order = useMemo(() => groups.flatMap((g) => (collapsed.has(g.status) ? [] : g.items)), [groups, collapsed])
  const cursorIndex = cursor ? order.findIndex((t) => t.id === cursor) : -1
  const move = (delta: number) => {
    if (!order.length) return
    const next = order[Math.max(0, Math.min(order.length - 1, cursorIndex < 0 ? 0 : cursorIndex + delta))]
    setCursor(next.id)
  }
  useEffect(() => {
    if (cursor) listRef.current?.querySelector(`[data-task-row="${cursor}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [cursor])
  const current = cursorIndex >= 0 ? order[cursorIndex] : undefined
  const idle = () => document.activeElement === document.body || document.activeElement === null
  useHotkeys(
    {
      j: () => move(1),
      k: () => move(-1),
      // Row actions only while a row has the keyboard cursor, so Enter/Delete keep their usual meaning elsewhere.
      ...(current
        ? {
            ArrowDown: (e: KeyboardEvent) => {
              e.preventDefault()
              move(1)
            },
            ArrowUp: (e: KeyboardEvent) => {
              e.preventDefault()
              move(-1)
            },
            x: () => toggleSel(current.id),
            o: () => openTask(current.id),
            e: () => toggle.toggle(current),
            ...(idle() ? { Enter: () => openTask(current.id) } : {}),
            Delete: () => deleteSelected(selectedIds.length ? selectedIds : [current.id]),
            Escape: () => {
              setSelected(new Set())
              setCursor(null)
            },
          }
        : {}),
    },
    !loading && tasks.length > 0,
  )

  if (loading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-12 w-full rounded-lg" />
        ))}
      </div>
    )
  }

  if (tasks.length === 0) {
    return <EmptyState icon={<ListChecks />} title="No tasks match" description="Try clearing filters, or add a task with the quick-add bar above." />
  }

  return (
    <div className="relative" ref={listRef}>
      <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-soft">
        <div className="flex items-center gap-3 border-b border-border bg-surface-2/50 px-3 py-2">
          <Checkbox checked={allSelected} indeterminate={selectedIds.length > 0} onChange={(c) => setSelected(c ? new Set(visibleIds) : new Set())} label="Select all tasks" />
          <SortHeader label="Task" k="title" sort={sort} setSort={setSort} className="flex-1" />
          <SortHeader label="Project" k="project" sort={sort} setSort={setSort} className="hidden w-36 md:inline-flex" />
          <SortHeader label="Priority" k="priority" sort={sort} setSort={setSort} className="hidden w-24 sm:inline-flex" />
          <SortHeader label="Due" k="dueDate" sort={sort} setSort={setSort} className="w-28 justify-end" />
        </div>
        {groups.map((g) => {
          const isCollapsed = collapsed.has(g.status)
          return (
            <section key={g.status} aria-label={STATUS_META[g.status].label}>
              <button
                type="button"
                onClick={() =>
                  setCollapsed((s) => {
                    const n = new Set(s)
                    if (n.has(g.status)) n.delete(g.status)
                    else n.add(g.status)
                    return n
                  })
                }
                aria-expanded={!isCollapsed}
                className="flex w-full items-center gap-2 border-b border-border bg-surface-2/30 px-3 py-1.5 text-left text-xs font-semibold text-fg-muted hover:bg-surface-2"
              >
                <ChevronRight className={cn('size-3.5 transition-transform', !isCollapsed && 'rotate-90')} />
                <span className={cn('size-2 rounded-full', STATUS_META[g.status].dot)} />
                {STATUS_META[g.status].label}
                <span className="font-normal tabular text-fg-subtle">{g.items.length}</span>
              </button>
              <AnimatePresence initial={false}>
                {!isCollapsed && (
                  <motion.ul initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                    {g.items.map((t, i) => (
                      <motion.li
                        key={t.id}
                        layout="position"
                        initial={{ opacity: 0, x: -4 }}
                        animate={{ opacity: 1, x: 0, transition: { delay: Math.min(i, 12) * 0.02 } }}
                        data-task-row={t.id}
                        aria-current={cursor === t.id || undefined}
                        onMouseEnter={() => cursor && setCursor(t.id)}
                        className={cn(
                          'group relative flex items-center gap-3 border-b border-border px-3 py-2 last:border-b-0 hover:bg-surface-2/60',
                          selected.has(t.id) && 'bg-accent-soft',
                          cursor === t.id && 'bg-surface-2 before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-full before:bg-accent',
                        )}
                      >
                        <Checkbox checked={selected.has(t.id)} onChange={() => toggleSel(t.id)} label={`Select ${t.title}`} />
                        <CheckCircle checked={t.status === 'done'} onChange={() => toggle.toggle(t)} label={`Complete ${t.title}`} size="sm" />
                        <button type="button" onClick={() => openTask(t.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                          <span className={cn('truncate text-[13px] font-medium', t.status === 'done' && 'text-fg-subtle line-through')}>{t.title}</span>
                          {t.recurrenceLabel && (
                            <span title={t.recurrenceLabel} className="shrink-0 text-accent">
                              <Repeat className="size-3.5" aria-label={`Repeats: ${t.recurrenceLabel}`} />
                            </span>
                          )}
                          {t.subtaskCount > 0 && <span className="shrink-0 text-[11px] tabular text-fg-subtle">{t.subtaskDoneCount}/{t.subtaskCount}</span>}
                          {t.trackedMinutes > 0 && <span className="hidden shrink-0 text-[11px] tabular text-fg-subtle lg:inline">{formatDuration(t.trackedMinutes)}</span>}
                        </button>
                        <span className="hidden gap-1 xl:flex">
                          {t.tags.slice(0, 2).map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => onTag?.(tag)}
                              title={`Show tasks tagged ${tag}`}
                              className="inline-flex h-5 items-center rounded-md bg-surface-2 px-1.5 text-[11px] font-medium text-fg-muted ring-1 ring-inset ring-border transition-colors hover:text-accent hover:ring-accent/40"
                            >
                              #{tag}
                            </button>
                          ))}
                        </span>
                        <span className="hidden w-36 truncate text-xs text-fg-subtle md:block">{t.projectName ?? '—'}</span>
                        <span className="hidden w-24 sm:block">
                          <PriorityBadge priority={t.priority} />
                        </span>
                        <span className="flex w-28 justify-end">
                          <DueLabel date={t.dueDate} done={t.status === 'done'} />
                        </span>
                      </motion.li>
                    ))}
                  </motion.ul>
                )}
              </AnimatePresence>
            </section>
          )
        })}
      </div>

      <AnimatePresence>
        {selectedIds.length > 0 && (
          <motion.div
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 400, damping: 32 }}
            className="glass fixed inset-x-3 bottom-20 z-40 mx-auto flex max-w-xl flex-wrap items-center gap-2 rounded-2xl border border-border p-2 pl-4 shadow-pop md:bottom-6"
            role="toolbar"
            aria-label="Bulk actions"
          >
            <span className="text-[13px] font-medium tabular">{selectedIds.length} selected</span>
            <div className="ml-auto flex flex-wrap items-center gap-1">
              <Button size="sm" variant="ghost" leftIcon={<CheckCheck />} loading={bulkBusy} onClick={() => runBulk('Completed', { status: 'done' })}>
                Complete
              </Button>
              <DropdownMenu
                label="Set status"
                placement="top-start"
                items={TASK_STATUSES.map((st: TaskStatus) => ({ label: STATUS_META[st].label, icon: <CircleDot />, onSelect: () => runBulk('Updated', { status: st }) }))}
                trigger={(p) => (
                  <Button {...p} size="sm" variant="ghost" leftIcon={<CircleDot />} disabled={bulkBusy} className="max-sm:hidden">
                    Status
                  </Button>
                )}
              />
              <DropdownMenu
                label="Set priority"
                placement="top-start"
                items={TASK_PRIORITIES.map((p: TaskPriority) => ({
                  label: PRIORITY_META[p].label,
                  icon: <Flag />,
                  onSelect: () => runBulk('Updated', { priority: p }),
                }))}
                trigger={(p) => (
                  <Button {...p} size="sm" variant="ghost" leftIcon={<Flag />} disabled={bulkBusy}>
                    Priority
                  </Button>
                )}
              />
              <DropdownMenu
                label="Set due date"
                placement="top-start"
                items={[
                  ...duePresets().map((d) => ({ label: d.label, icon: <CalendarDays />, onSelect: () => runBulk('Rescheduled', { dueDate: d.value }) })),
                  { type: 'separator' as const },
                  { label: 'Clear due date', icon: <X />, onSelect: () => runBulk('Updated', { dueDate: null }) },
                ]}
                trigger={(p) => (
                  <Button {...p} size="sm" variant="ghost" leftIcon={<CalendarDays />} disabled={bulkBusy}>
                    Due
                  </Button>
                )}
              />
              <DropdownMenu
                label="Move to project"
                placement="top-start"
                items={[
                  ...(projects.data ?? []).map((pr) => ({ label: pr.name, icon: <FolderKanban />, onSelect: () => runBulk('Moved', { projectId: pr.id }) })),
                  { type: 'separator' as const },
                  { label: 'No project', icon: <X />, onSelect: () => runBulk('Updated', { projectId: null }) },
                ]}
                trigger={(p) => (
                  <Button {...p} size="sm" variant="ghost" leftIcon={<FolderKanban />} disabled={bulkBusy} className="max-sm:hidden">
                    Project
                  </Button>
                )}
              />
              <Tooltip content="Delete (you can undo)">
                <Button size="sm" variant="ghost" className="text-rose-600 dark:text-rose-400" leftIcon={<Trash2 />} disabled={bulkBusy} onClick={() => deleteSelected()}>
                  Delete
                </Button>
              </Tooltip>
              <Button size="icon-sm" variant="ghost" aria-label="Clear selection" onClick={() => setSelected(new Set())}>
                <X />
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <p className="mt-2 hidden items-center gap-1.5 text-[11px] text-fg-subtle md:flex">
        <Keyboard className="size-3.5" /> <Kbd>J</Kbd>/<Kbd>K</Kbd> move · <Kbd>X</Kbd> select · <Kbd>E</Kbd> complete · <Kbd>O</Kbd> open · <Kbd>Del</Kbd> delete
      </p>
    </div>
  )
}
