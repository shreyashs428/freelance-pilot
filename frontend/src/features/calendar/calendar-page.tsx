import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { CalendarDays, ChevronLeft, ChevronRight, FolderKanban, ListChecks, Plus, ReceiptText, Repeat, UserRound, type LucideIcon } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Page, PageHeader } from '@/components/page'
import { Button, Skeleton, Tabs } from '@/components/ui'
import { useCreateTask } from '@/features/tasks/hooks'
import { formatCurrency, formatDayHeading } from '@/lib/format'
import { useToday } from '@/hooks/use-today'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { CALENDAR_ITEM_TYPES, type CalendarItem, type CalendarItemType, type ISODate } from '@/types'
import { groupByDate, rangeTitle, sameMonth, shiftAnchor, visibleDays, visibleRange, type CalendarMode } from './calendar-math'
import { useCalendar, useReschedule } from './hooks'

const TYPE_META: Record<CalendarItemType, { label: string; icon: LucideIcon; chip: string; dot: string }> = {
  task: { label: 'Tasks', icon: ListChecks, chip: 'bg-indigo-500/10 text-indigo-700 ring-indigo-500/20 dark:text-indigo-300', dot: 'bg-indigo-500' },
  follow_up: { label: 'Follow-ups', icon: UserRound, chip: 'bg-sky-500/10 text-sky-700 ring-sky-500/20 dark:text-sky-300', dot: 'bg-sky-500' },
  invoice: { label: 'Invoices', icon: ReceiptText, chip: 'bg-emerald-500/10 text-emerald-700 ring-emerald-500/20 dark:text-emerald-300', dot: 'bg-emerald-500' },
  project: { label: 'Deadlines', icon: FolderKanban, chip: 'bg-violet-500/10 text-violet-700 ring-violet-500/20 dark:text-violet-300', dot: 'bg-violet-500' },
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MAX_IN_CELL = 3

function ItemChip({ item, dragging, onOpen, compact }: { item: CalendarItem; dragging?: boolean; onOpen?: (i: CalendarItem) => void; compact?: boolean }) {
  const meta = TYPE_META[item.type]
  const draggable = useDraggable({ id: item.id, data: { item }, disabled: !item.movable || item.done })
  const Icon = meta.icon
  return (
    <button
      ref={draggable.setNodeRef}
      type="button"
      {...draggable.listeners}
      {...draggable.attributes}
      onClick={(e) => {
        e.stopPropagation()
        onOpen?.(item)
      }}
      title={`${item.title}${item.subtitle ? ` · ${item.subtitle}` : ''}${item.movable && !item.done ? ' (drag to reschedule)' : ''}`}
      aria-label={`${meta.label.replace(/s$/, '')}: ${item.title}${item.overdue ? ', overdue' : ''}${item.done ? ', done' : ''}`}
      className={cn(
        'flex w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-[11.5px] font-medium ring-1 ring-inset transition-[opacity,box-shadow,transform] hover:shadow-soft',
        meta.chip,
        item.done && 'opacity-55 line-through',
        item.overdue && 'ring-rose-500/50',
        item.movable && !item.done && 'cursor-grab active:cursor-grabbing',
        draggable.isDragging && 'opacity-30',
        dragging && 'rotate-1 cursor-grabbing shadow-pop',
      )}
    >
      {item.color ? <span className="size-1.5 shrink-0 rounded-full" style={{ background: item.color }} /> : <Icon className="size-3 shrink-0" aria-hidden="true" />}
      {item.time && !compact && <span className="shrink-0 tabular opacity-70">{item.time}</span>}
      <span className="truncate">{item.title}</span>
      {item.recurrence && <Repeat className="ml-auto size-3 shrink-0 opacity-70" aria-label={item.recurrence} />}
    </button>
  )
}

function DayCell({
  date,
  items,
  mode,
  inMonth,
  today,
  selected,
  onSelect,
  onOpen,
}: {
  date: ISODate
  items: CalendarItem[]
  mode: CalendarMode
  inMonth: boolean
  today: ISODate
  selected: boolean
  onSelect: (d: ISODate) => void
  onOpen: (i: CalendarItem) => void
}) {
  const drop = useDroppable({ id: date })
  const limit = mode === 'month' ? MAX_IN_CELL : Infinity
  const shown = items.slice(0, limit)
  const hidden = items.length - shown.length
  const isToday = date === today
  const dayNum = Number(date.slice(8, 10))
  return (
    <div
      ref={drop.setNodeRef}
      role="gridcell"
      aria-selected={selected}
      aria-label={`${formatDayHeading(date)}, ${items.length} ${items.length === 1 ? 'item' : 'items'}`}
      onClick={() => onSelect(date)}
      className={cn(
        'group relative flex min-w-0 cursor-pointer flex-col gap-1 border-b border-r border-border p-1.5 transition-colors',
        mode === 'month' ? 'min-h-24 sm:min-h-28' : 'min-h-64',
        !inMonth && 'bg-surface-2/40',
        date < today && 'bg-surface-2/20',
        selected && 'bg-accent-soft/60',
        drop.isOver && 'bg-accent-soft ring-2 ring-inset ring-accent/50',
      )}
    >
      <div className="flex items-center justify-between">
        <span
          className={cn(
            'grid size-6 place-items-center rounded-full text-xs font-medium tabular',
            isToday ? 'bg-accent text-white shadow-glow' : inMonth ? 'text-fg-muted' : 'text-fg-subtle/60',
          )}
        >
          {dayNum}
        </span>
        {items.length > 0 && mode === 'month' && <span className="hidden text-[10px] tabular text-fg-subtle sm:inline">{items.length}</span>}
      </div>
      <div className="flex min-w-0 flex-col gap-0.5">
        {shown.map((i) => (
          <ItemChip key={i.id} item={i} onOpen={onOpen} compact={mode === 'month'} />
        ))}
        {hidden > 0 && <span className="px-1 text-[11px] font-medium text-fg-subtle group-hover:text-accent">+{hidden} more</span>}
      </div>
    </div>
  )
}

function DayPanel({ date, items, onOpen, onClose }: { date: ISODate; items: CalendarItem[]; onOpen: (i: CalendarItem) => void; onClose: () => void }) {
  const [title, setTitle] = useState('')
  const create = useCreateTask({ silent: true })
  const currency = useAuthStore((s) => s.user?.currency ?? 'USD')
  return (
    <motion.aside
      key={date}
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 12 }}
      transition={{ duration: 0.18 }}
      className="rounded-2xl border border-border bg-surface p-4 shadow-soft"
      aria-label={`Agenda for ${formatDayHeading(date)}`}
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold">{formatDayHeading(date)}</h2>
        <Button size="xs" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!title.trim()) return
          create.mutate({ title: title.trim(), dueDate: date }, { onSuccess: () => setTitle('') })
        }}
        className="mb-3 flex items-center gap-2 rounded-lg border border-border bg-surface-2/50 px-2 focus-within:border-accent/60"
      >
        <Plus className="size-4 text-fg-subtle" />
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a task for this day…" aria-label="New task title" className="h-9 min-w-0 flex-1 bg-transparent text-[13px] outline-none" />
        {title.trim() && (
          <Button type="submit" size="xs" variant="primary" loading={create.isPending}>
            Add
          </Button>
        )}
      </form>
      {items.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-fg-subtle">Nothing scheduled. Drag an item here or add a task.</p>
      ) : (
        <ul className="space-y-1">
          {items.map((i) => {
            const meta = TYPE_META[i.type]
            const Icon = meta.icon
            return (
              <li key={i.id}>
                <button type="button" onClick={() => onOpen(i)} className="flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-surface-2">
                  <span className={cn('mt-0.5 grid size-6 shrink-0 place-items-center rounded-md ring-1 ring-inset', meta.chip)}>
                    <Icon className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn('block truncate text-[13px] font-medium', i.done && 'text-fg-subtle line-through')}>{i.title}</span>
                    <span className="block truncate text-xs text-fg-subtle">
                      {[i.time, i.subtitle, i.amount != null ? formatCurrency(i.amount, currency) : null, i.recurrence, i.overdue ? 'Overdue' : null].filter(Boolean).join(' · ') || meta.label}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </motion.aside>
  )
}

export default function CalendarPage() {
  const [params, setParams] = useSearchParams()
  const todayLocal = useToday()
  const mode: CalendarMode = params.get('view') === 'week' ? 'week' : 'month'
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? (params.get('date') as ISODate) : todayLocal
  const hideParam = params.get('hide') ?? ''
  const hiddenTypes = useMemo(() => new Set(hideParam.split(',').filter(Boolean) as CalendarItemType[]), [hideParam])
  const [selected, setSelected] = useState<ISODate | null>(null)
  const [active, setActive] = useState<CalendarItem | null>(null)
  const [direction, setDirection] = useState(0)

  const { from, to } = visibleRange(mode, anchor)
  const days = useMemo(() => visibleDays(mode, anchor), [mode, anchor])
  const calendar = useCalendar(from, to)
  const reschedule = useReschedule()
  const openTask = useUiStore((s) => s.openTask)
  const navigate = useNavigate()
  const today = calendar.data?.today ?? todayLocal

  const items = useMemo(() => (calendar.data?.items ?? []).filter((i) => !hiddenTypes.has(i.type)), [calendar.data, hiddenTypes])
  const byDate = useMemo(() => groupByDate(items), [items])
  const counts = useMemo(() => {
    const c: Record<CalendarItemType, number> = { task: 0, follow_up: 0, invoice: 0, project: 0 }
    for (const i of calendar.data?.items ?? []) c[i.type]++
    return c
  }, [calendar.data])
  const overdue = items.filter((i) => i.overdue).length

  const update = (patch: Record<string, string | null>) =>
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
  const go = (dir: -1 | 1) => {
    setDirection(dir)
    update({ date: shiftAnchor(mode, anchor, dir) })
  }
  const toggleType = (t: CalendarItemType) => {
    const next = new Set(hiddenTypes)
    if (next.has(t)) next.delete(t)
    else next.add(t)
    update({ hide: [...next].join(',') || null })
  }
  const openItem = (i: CalendarItem) => (i.type === 'task' ? openTask(i.entityId) : navigate(i.href))

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  )
  const onDragStart = (e: DragStartEvent) => setActive((e.active.data.current?.item as CalendarItem) ?? null)
  const onDragEnd = (e: DragEndEvent) => {
    setActive(null)
    const item = e.active.data.current?.item as CalendarItem | undefined
    const date = e.over?.id as ISODate | undefined
    if (item && date && date !== item.date) reschedule.mutate({ item, date })
  }

  return (
    <Page title="Calendar" wide>
      <PageHeader
        title="Calendar"
        description={
          calendar.data
            ? `${items.length} ${items.length === 1 ? 'item' : 'items'} in view${overdue ? ` · ${overdue} overdue` : ''}. Drag anything to reschedule it.`
            : 'Tasks, follow-ups, invoice due dates and deadlines in one place.'
        }
        actions={
          <Tabs
            label="Calendar view"
            value={mode}
            onChange={(v) => update({ view: v === 'month' ? null : v })}
            items={[
              { value: 'month', label: 'Month', icon: <CalendarDays /> },
              { value: 'week', label: 'Week', icon: <ListChecks /> },
            ]}
          />
        }
      />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button size="icon-sm" variant="ghost" aria-label={mode === 'month' ? 'Previous month' : 'Previous week'} onClick={() => go(-1)}>
            <ChevronLeft />
          </Button>
          <Button size="sm" variant="secondary" onClick={() => update({ date: null })} disabled={visibleDays(mode, anchor).includes(todayLocal) && (mode === 'week' || sameMonth(anchor, todayLocal))}>
            Today
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label={mode === 'month' ? 'Next month' : 'Next week'} onClick={() => go(1)}>
            <ChevronRight />
          </Button>
        </div>
        <h2 className="min-w-40 text-base font-semibold tracking-tight" aria-live="polite">
          {rangeTitle(mode, anchor)}
        </h2>
        <div className="ml-auto flex flex-wrap gap-1.5" role="group" aria-label="Show item types">
          {CALENDAR_ITEM_TYPES.map((t) => {
            const on = !hiddenTypes.has(t)
            return (
              <button
                key={t}
                type="button"
                aria-pressed={on}
                onClick={() => toggleType(t)}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium ring-1 ring-inset transition-all',
                  on ? TYPE_META[t].chip : 'text-fg-subtle ring-border hover:text-fg',
                )}
              >
                <span className={cn('size-1.5 rounded-full', on ? TYPE_META[t].dot : 'bg-border-strong')} />
                {TYPE_META[t].label}
                <span className="tabular opacity-70">{counts[t]}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className={cn('grid gap-4', selected && 'lg:grid-cols-[minmax(0,1fr)_20rem]')}>
        <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setActive(null)}>
          <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-soft">
            <div className="grid grid-cols-7 border-b border-border bg-surface-2/50" role="row">
              {WEEKDAYS.map((d, i) => (
                <div key={d} role="columnheader" className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
                  {mode === 'week' ? `${d} ${Number(days[i].slice(8, 10))}` : d}
                </div>
              ))}
            </div>
            {calendar.isLoading ? (
              <div className="grid grid-cols-7 gap-px p-1">
                {Array.from({ length: mode === 'month' ? 35 : 7 }, (_, i) => (
                  <Skeleton key={i} className={mode === 'month' ? 'h-24' : 'h-64'} />
                ))}
              </div>
            ) : (
              <AnimatePresence mode="popLayout" initial={false} custom={direction}>
                <motion.div
                  key={`${mode}:${from}`}
                  role="grid"
                  aria-label={rangeTitle(mode, anchor)}
                  custom={direction}
                  initial={{ opacity: 0, x: direction * 24 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: direction * -24 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  className={cn('grid grid-cols-7 [&>*:nth-child(7n)]:border-r-0', calendar.isFetching && !calendar.isLoading && 'opacity-80')}
                >
                  {days.map((d) => (
                    <DayCell
                      key={d}
                      date={d}
                      items={byDate.get(d) ?? []}
                      mode={mode}
                      inMonth={mode === 'week' || sameMonth(d, anchor)}
                      today={today}
                      selected={selected === d}
                      onSelect={(day) => setSelected((s) => (s === day ? null : day))}
                      onOpen={openItem}
                    />
                  ))}
                </motion.div>
              </AnimatePresence>
            )}
          </div>
          <DragOverlay dropAnimation={{ duration: 180, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }}>{active ? <div className="w-44"><ItemChip item={active} dragging /></div> : null}</DragOverlay>
        </DndContext>
        <AnimatePresence>{selected && <DayPanel date={selected} items={byDate.get(selected) ?? []} onOpen={openItem} onClose={() => setSelected(null)} />}</AnimatePresence>
      </div>
      {calendar.isError && (
        <p className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/5 p-3 text-sm text-rose-600 dark:text-rose-400">
          Couldn’t load the calendar. <button className="underline" onClick={() => calendar.refetch()}>Try again</button>
        </p>
      )}
    </Page>
  )
}
