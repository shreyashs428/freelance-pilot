import { CalendarClock, Plus } from 'lucide-react'
import { useCallback, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { Kanban, movedPositions, type KanbanMove } from '@/components/kanban'
import { Avatar, Button, Skeleton } from '@/components/ui'
import { STAGE_META } from '@/lib/constants'
import { formatCurrency, formatRelativeTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { PROSPECT_STAGES, type Prospect, type ProspectFilters, type ProspectStage } from '@/types'
import { useNavigate } from 'react-router-dom'
import { useReorderProspects } from './hooks'
import { CloseDate, ScoreBadge, StaleBadge } from './prospect-badges'

const COLUMNS = PROSPECT_STAGES.map((s) => ({ id: s, title: STAGE_META[s].label, dot: STAGE_META[s].dot }))

export function ProspectCard({ p, overlay }: { p: Prospect; overlay?: boolean }) {
  const currency = useAuthStore((s) => s.user?.currency ?? 'USD')
  const overdue = p.nextFollowUpAt && new Date(p.nextFollowUpAt).getTime() < Date.now()
  return (
    <article
      data-prospect-card={p.id}
      className={cn(
        'cursor-grab rounded-xl border border-border bg-surface p-3 shadow-soft transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-px hover:border-accent/30 hover:shadow-glow active:cursor-grabbing motion-reduce:hover:translate-y-0',
        overlay && 'border-accent/40 shadow-pop',
        p.stage === 'won' && 'border-emerald-500/30',
        p.stale && 'border-sky-500/30',
      )}
    >
      <div className="flex items-start gap-2.5">
        <Avatar name={p.name} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold">{p.name}</p>
          <p className="truncate text-[11px] text-fg-subtle">{p.company ?? '—'}</p>
        </div>
        <ScoreBadge score={p.score} />
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="text-[13px] font-semibold tabular">{formatCurrency(p.value, currency)}</span>
        <span className="text-[11px] tabular text-fg-subtle">{p.probability}%</span>
      </div>
      {p.nextFollowUpAt && (
        <div className={cn('mt-2 flex items-center gap-1 text-[11px] font-medium', overdue ? 'text-rose-600 dark:text-rose-400' : 'text-fg-subtle')}>
          <CalendarClock className="size-3" /> Follow up {formatRelativeTime(p.nextFollowUpAt)}
        </div>
      )}
      {(p.expectedCloseDate || p.stale) && p.stage !== 'won' && p.stage !== 'lost' && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <CloseDate date={p.expectedCloseDate} />
          <StaleBadge stale={p.stale} />
        </div>
      )}
    </article>
  )
}

export function PipelineBoard({ prospects, filters, loading }: { prospects: Prospect[]; filters: ProspectFilters; loading?: boolean }) {
  const reorder = useReorderProspects(filters)
  const navigate = useNavigate()
  const openCreate = useUiStore((s) => s.openCreate)
  const celebrate = useUiStore((s) => s.celebrate)
  const currency = useAuthStore((s) => s.user?.currency ?? 'USD')
  const lastPointer = useRef<{ x: number; y: number } | null>(null)
  const getColumn = useCallback((p: Prospect) => p.stage, [])

  useEffect(() => {
    const onUp = (e: PointerEvent) => (lastPointer.current = { x: e.clientX, y: e.clientY })
    window.addEventListener('pointerup', onUp, true)
    return () => window.removeEventListener('pointerup', onUp, true)
  }, [])

  const onMove = ({ item, from, to, next }: KanbanMove<Prospect, ProspectStage>) => {
    const byId = new Map(prospects.map((p) => [p.id, p]))
    const changed = movedPositions(next, to, item.id, (id) => byId.get(id)?.position ?? 0)
    const nextList = PROSPECT_STAGES.flatMap((stage) => (next[stage] ?? []).map((id) => ({ ...byId.get(id)!, stage, position: changed.get(id) ?? byId.get(id)!.position })))
    const items = [...changed].map(([id, position]) => ({ id, stage: to, position }))
    const pointer = lastPointer.current
    reorder.mutate(
      { items, next: nextList },
      {
        onSuccess: () => {
          if (to === 'won' && from !== 'won') {
            requestAnimationFrame(() => {
              const el = document.querySelector(`[data-prospect-card="${item.id}"]`)
              const r = el?.getBoundingClientRect()
              celebrate(r ? r.left + r.width / 2 : pointer?.x, r ? r.top + r.height / 2 : pointer?.y)
            })
            toast.success(`Deal won — ${item.name}`, { description: `${formatCurrency(item.value, currency)} added to your wins 🎉` })
          } else if (from !== to) {
            toast.success(`Moved to ${STAGE_META[to].label}`, { description: item.name })
          }
        },
      },
    )
  }

  if (loading) {
    return (
      <div className="flex gap-3 overflow-hidden">
        {COLUMNS.slice(0, 5).map((c) => (
          <div key={c.id} className="w-72 shrink-0 space-y-2 rounded-2xl border border-border bg-surface-2/60 p-3">
            <Skeleton className="h-4 w-24" />
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-24 w-full rounded-xl" />
            ))}
          </div>
        ))}
      </div>
    )
  }

  return (
    <Kanban
      ariaLabel="Sales pipeline"
      columns={COLUMNS}
      items={prospects}
      getColumn={getColumn}
      getItemLabel={(p) => (p.company ? `${p.name}, ${p.company}` : p.name)}
      onMove={onMove}
      onOpen={(p) => navigate(`/prospects/${p.id}`)}
      renderCard={(p, { overlay }) => <ProspectCard p={p} overlay={overlay} />}
      columnMeta={(_c, items) => formatCurrency(items.reduce((s, p) => s + (p.value || 0), 0), currency)}
      columnClassName={(c) => (c === 'won' ? 'bg-emerald-500/[0.04]' : c === 'lost' ? 'opacity-90' : undefined)}
      columnAction={(c) => (
        <Button variant="ghost" size="icon-xs" aria-label={`Add prospect to ${STAGE_META[c].label}`} onClick={() => openCreate('prospect', { stage: c })}>
          <Plus />
        </Button>
      )}
    />
  )
}
