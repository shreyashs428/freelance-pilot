import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface KanbanColumn<C extends string> {
  id: C
  title: string
  dot: string
}

export type ColumnMap<C extends string> = Record<C, string[]>

export interface KanbanMove<T, C extends string> {
  item: T
  from: C
  to: C
  /** Full ordering of every column after the move (ids). */
  next: ColumnMap<C>
}

export interface KanbanProps<T extends { id: string }, C extends string> {
  columns: KanbanColumn<C>[]
  items: T[]
  getColumn: (item: T) => C
  renderCard: (item: T, state: { overlay: boolean }) => ReactNode
  onMove: (move: KanbanMove<T, C>) => void
  onOpen?: (item: T) => void
  columnMeta?: (col: C, items: T[]) => ReactNode
  columnAction?: (col: C) => ReactNode
  columnClassName?: (col: C) => string | undefined
  emptyLabel?: string
  ariaLabel: string
  getItemLabel: (item: T) => string
}

function group<T extends { id: string }, C extends string>(columns: KanbanColumn<C>[], items: T[], getColumn: (i: T) => C): ColumnMap<C> {
  const map = Object.fromEntries(columns.map((c) => [c.id, [] as string[]])) as ColumnMap<C>
  for (const item of items) map[getColumn(item)]?.push(item.id)
  return map
}

function SortableCard<T extends { id: string }>({
  item,
  render,
  onOpen,
  layoutEnabled,
  label,
}: {
  item: T
  render: (item: T, state: { overlay: boolean }) => ReactNode
  onOpen?: (item: T) => void
  layoutEnabled: boolean
  label: string
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id })
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn('touch-manipulation rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring', isDragging && 'opacity-40')}
      {...attributes}
      {...listeners}
      aria-label={label}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('a,button,input,select,textarea') && e.target !== e.currentTarget) return
        onOpen?.(item)
      }}
      onKeyDown={(e) => {
        listeners?.onKeyDown?.(e)
        if (e.key === 'Enter' && e.target === e.currentTarget && !isDragging) onOpen?.(item)
      }}
    >
      <motion.div layout={layoutEnabled ? 'position' : false} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ duration: 0.2 }}>
        {render(item, { overlay: false })}
      </motion.div>
    </div>
  )
}

function Column<C extends string>({ id, children, className }: { id: C; children: ReactNode; className?: string }) {
  const { setNodeRef, isOver } = useDroppable({ id })
  return (
    <div
      ref={setNodeRef}
      className={cn('flex min-h-24 flex-1 flex-col gap-2 rounded-xl p-1.5 transition-colors duration-150', isOver && 'bg-accent-soft ring-1 ring-accent/30', className)}
    >
      {children}
    </div>
  )
}

/** Generic multi-column sortable board (pointer, touch and keyboard via dnd-kit). */
export function Kanban<T extends { id: string }, C extends string>({
  columns,
  items,
  getColumn,
  renderCard,
  onMove,
  onOpen,
  columnMeta,
  columnAction,
  columnClassName,
  emptyLabel = 'Drop here',
  ariaLabel,
  getItemLabel,
}: KanbanProps<T, C>) {
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const derived = useMemo(() => group(columns, items, getColumn), [columns, items, getColumn])
  const [dragMap, setDragMap] = useState<ColumnMap<C> | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [recentlyDropped, setRecentlyDropped] = useState(false)
  // The order a drop produced, shown until `items` (the parent's optimistic cache update, which arrives a
  // tick later) or a short timeout takes over, so the card never flashes back into its old column.
  const [dropped, setDropped] = useState<{ map: ColumnMap<C>; items: T[] } | null>(null)
  const droppedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(droppedTimer.current), [])
  const originRef = useRef<C | null>(null)
  if (dropped && dropped.items !== items) setDropped(null)
  const map = dragMap ?? (dropped && dropped.items === items ? dropped.map : null) ?? derived
  const colTitle = (c: C | null | undefined) => columns.find((x) => x.id === c)?.title ?? ''

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] },
    }),
  )

  const findColumn = (id: UniqueIdentifier, m: ColumnMap<C> = map): C | null => {
    const key = String(id)
    if (key in m) return key as C
    return (Object.keys(m) as C[]).find((c) => m[c].includes(key)) ?? null
  }

  const onDragStart = ({ active }: DragStartEvent) => {
    setActiveId(String(active.id))
    originRef.current = findColumn(active.id, derived)
    setDragMap(derived)
  }

  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return
    setDragMap((prev) => {
      const m = prev ?? derived
      const from = findColumn(active.id, m)
      const to = findColumn(over.id, m)
      if (!from || !to || from === to) return prev
      const fromIds = m[from].filter((x) => x !== active.id)
      const toIds = [...m[to]]
      const overIndex = toIds.indexOf(String(over.id))
      const insertAt = overIndex >= 0 ? overIndex : toIds.length
      toIds.splice(insertAt, 0, String(active.id))
      return { ...m, [from]: fromIds, [to]: toIds }
    })
  }

  const finish = () => {
    setActiveId(null)
    setDragMap(null)
    setRecentlyDropped(true)
    setTimeout(() => setRecentlyDropped(false), 350)
  }

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const m = dragMap ?? derived
    const item = byId.get(String(active.id))
    const from = originRef.current
    const to = findColumn(active.id, m)
    if (!over || !item || !from || !to) {
      finish()
      return
    }
    let next = m
    const overCol = findColumn(over.id, m)
    if (overCol === to) {
      const ids = m[to]
      const oldIndex = ids.indexOf(String(active.id))
      const newIndex = ids.indexOf(String(over.id))
      if (newIndex >= 0 && oldIndex !== newIndex) next = { ...m, [to]: arrayMove(ids, oldIndex, newIndex) }
    }
    const changed = from !== to || next[to].join() !== derived[to].join()
    if (changed) {
      setDropped({ map: next, items })
      clearTimeout(droppedTimer.current)
      droppedTimer.current = setTimeout(() => setDropped(null), 2000)
    }
    finish()
    if (changed) onMove({ item, from, to, next })
  }

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${getItemLabel(byId.get(String(active.id))!)} from ${colTitle(findColumn(active.id))}.`,
    onDragOver: ({ active, over }) =>
      over ? `${getItemLabel(byId.get(String(active.id))!)} is over ${colTitle(findColumn(over.id))}.` : undefined,
    onDragEnd: ({ active, over }) =>
      over ? `Dropped ${getItemLabel(byId.get(String(active.id))!)} in ${colTitle(findColumn(over.id))}.` : 'Drop cancelled.',
    onDragCancel: ({ active }) => `Moving ${getItemLabel(byId.get(String(active.id))!)} was cancelled.`,
  }

  const activeItem = activeId ? byId.get(activeId) : undefined

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={finish}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable: 'To pick up a card, press space. Use the arrow keys to move it between columns, then press space again to drop it, or escape to cancel. Press enter to open it.',
        },
      }}
    >
      <div role="region" aria-label={ariaLabel} className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        {columns.map((col) => {
          const ids = map[col.id] ?? []
          const colItems = ids.map((id) => byId.get(id)).filter(Boolean) as T[]
          return (
            <section
              key={col.id}
              aria-label={`${col.title} column, ${colItems.length} items`}
              className={cn('flex w-[84vw] max-w-[320px] shrink-0 snap-start flex-col rounded-2xl border border-border bg-surface-2/60 sm:w-72', columnClassName?.(col.id))}
            >
              <header className="flex items-center gap-2 px-3 pb-1 pt-3">
                <span className={cn('size-2 rounded-full', col.dot)} aria-hidden="true" />
                <h3 className="text-[13px] font-semibold">{col.title}</h3>
                <span className="rounded-full bg-surface-3 px-1.5 text-[11px] font-medium tabular text-fg-muted">{colItems.length}</span>
                <div className="ml-auto flex items-center gap-1">{columnAction?.(col.id)}</div>
              </header>
              {columnMeta && <div className="px-3 pb-1 text-[11px] text-fg-subtle tabular">{columnMeta(col.id, colItems)}</div>}
              <SortableContext items={ids} strategy={verticalListSortingStrategy}>
                <Column id={col.id}>
                  <AnimatePresence initial={false}>
                    {colItems.map((item) => (
                      <SortableCard
                        key={item.id}
                        item={item}
                        render={renderCard}
                        onOpen={onOpen}
                        layoutEnabled={!activeId && !recentlyDropped}
                        label={getItemLabel(item)}
                      />
                    ))}
                  </AnimatePresence>
                  {colItems.length === 0 && (
                    <div className="flex h-20 items-center justify-center rounded-lg border border-dashed border-border text-xs text-fg-subtle">{emptyLabel}</div>
                  )}
                </Column>
              </SortableContext>
            </section>
          )
        })}
      </div>
      <DragOverlay dropAnimation={{ duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }}>
        {activeItem ? <div className="rotate-[1.5deg] scale-[1.03] cursor-grabbing">{renderCard(activeItem, { overlay: true })}</div> : null}
      </DragOverlay>
    </DndContext>
  )
}

/**
 * New positions after a board move: `id → position` for every card whose position has to change.
 * Only the moved card gets one, between the positions of its new neighbours, so cards that are not on the
 * board right now (filtered out by a search or a saved view, or waiting out an undo) keep their place.
 * Renumbering the visible cards 0…n-1 instead would push those hidden cards around in the full list.
 * When the neighbours leave no room (equal positions), the visible column is numbered from its lowest position.
 */
export function movedPositions<C extends string>(next: ColumnMap<C>, to: C, movedId: string, positionOf: (id: string) => number): Map<string, number> {
  const ids = next[to] ?? []
  const i = ids.indexOf(movedId)
  if (i < 0) return new Map()
  const before = i > 0 ? positionOf(ids[i - 1]) : null
  const after = i < ids.length - 1 ? positionOf(ids[i + 1]) : null
  let position: number | null
  if (before !== null && after !== null) {
    const mid = before + (after - before) / 2
    position = mid > before && mid < after ? mid : null
  } else if (before !== null) position = Math.floor(before) + 1
  else if (after !== null) position = Math.ceil(after) - 1
  else position = positionOf(movedId)
  if (position !== null) return new Map([[movedId, position]])
  const base = Math.min(...ids.filter((id) => id !== movedId).map(positionOf))
  return new Map(ids.map((id, n) => [id, base + n]))
}
