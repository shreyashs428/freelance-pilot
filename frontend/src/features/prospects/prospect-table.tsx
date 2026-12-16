import { ArrowDown, ArrowUp, UserPlus, Users } from 'lucide-react'
import { motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ShowMore } from '@/components/show-more'
import { Avatar, Button, EmptyState, Skeleton } from '@/components/ui'
import { useProgressiveList } from '@/hooks/use-progressive-list'
import { SOURCE_LABELS, STAGE_META } from '@/lib/constants'
import { formatCurrency, formatRelativeTime, formatShortDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { PROSPECT_STAGES, type Prospect } from '@/types'
import { ScoreBadge, StaleBadge, StagePill } from './prospect-badges'

type Key = 'name' | 'stage' | 'value' | 'score' | 'nextFollowUpAt' | 'source' | 'lastContactedAt' | 'expectedCloseDate'

const stageRank = (s: Prospect['stage']) => PROSPECT_STAGES.indexOf(s)

function cmp(a: Prospect, b: Prospect, k: Key) {
  switch (k) {
    case 'name':
      return a.name.localeCompare(b.name)
    case 'stage':
      return stageRank(a.stage) - stageRank(b.stage)
    case 'value':
      return a.value - b.value
    case 'score':
      return a.score - b.score
    case 'source':
      return SOURCE_LABELS[a.source].localeCompare(SOURCE_LABELS[b.source])
    case 'nextFollowUpAt':
      return (a.nextFollowUpAt ?? '9999').localeCompare(b.nextFollowUpAt ?? '9999')
    case 'lastContactedAt':
      return (a.lastContactedAt ?? '').localeCompare(b.lastContactedAt ?? '')
    case 'expectedCloseDate':
      return (a.expectedCloseDate ?? '9999').localeCompare(b.expectedCloseDate ?? '9999')
  }
}

export function ProspectTable({ prospects, loading }: { prospects: Prospect[]; loading?: boolean }) {
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 }>({ key: 'score', dir: -1 })
  const navigate = useNavigate()
  const currency = useAuthStore((s) => s.user?.currency ?? 'USD')
  const openCreate = useUiStore((s) => s.openCreate)
  const sorted = useMemo(() => [...prospects].sort((a, b) => cmp(a, b, sort.key) * sort.dir), [prospects, sort])
  const page = useProgressiveList(sorted, { pageSize: 100, resetKey: `${sort.key}:${sort.dir}` })
  const rows = page.visible

  if (loading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-12 w-full rounded-lg" />
        ))}
      </div>
    )
  }
  if (!prospects.length)
    return (
      <EmptyState
        icon={<Users />}
        title="No prospects yet"
        description="Add a lead with its deal value and probability: the dashboard, pipeline insights and income goal all build on it. Press ⇧N anywhere, or import a CSV."
        action={
          <Button variant="primary" leftIcon={<UserPlus />} onClick={() => openCreate('prospect')}>
            Add your first prospect
          </Button>
        }
      />
    )

  const th = (k: Key, label: string, className?: string) => {
    const active = sort.key === k
    return (
      <th key={k} scope="col" aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'} className={cn('px-3 py-2.5 text-left font-semibold', className)}>
        <button
          type="button"
          onClick={() => setSort({ key: k, dir: active ? (sort.dir === 1 ? -1 : 1) : k === 'name' || k === 'source' || k === 'stage' ? 1 : -1 })}
          className={cn('inline-flex items-center gap-1 text-[11px] uppercase tracking-wider hover:text-fg', active ? 'text-fg' : 'text-fg-subtle')}
        >
          {label}
          {active && (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
        </button>
      </th>
    )
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-soft">
      <table className="w-full min-w-[860px] text-[13px]">
        <thead className="border-b border-border bg-surface-2/50">
          <tr>
            {th('name', 'Prospect')}
            {th('stage', 'Stage')}
            {th('value', 'Value', 'text-right')}
            {th('score', 'Score')}
            {th('expectedCloseDate', 'Close date')}
            {th('nextFollowUpAt', 'Next follow-up')}
            {th('lastContactedAt', 'Last contact')}
            {th('source', 'Source')}
          </tr>
        </thead>
        <tbody>
          {rows.map((p, i) => (
            <motion.tr
              key={p.id}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { delay: Math.min(i, 15) * 0.015 } }}
              onClick={() => navigate(`/prospects/${p.id}`)}
              className="cursor-pointer border-b border-border transition-colors last:border-b-0 hover:bg-surface-2/60"
            >
              <td className="px-3 py-2.5">
                <a
                  href={`/prospects/${p.id}`}
                  onClick={(e) => {
                    e.preventDefault()
                    navigate(`/prospects/${p.id}`)
                  }}
                  className="flex items-center gap-2.5 outline-none focus-visible:underline"
                >
                  <Avatar name={p.name} size="sm" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{p.name}</span>
                    <span className="block truncate text-[11px] text-fg-subtle">{p.company ?? p.email ?? '—'}</span>
                  </span>
                </a>
              </td>
              <td className="px-3 py-2.5">
                <span className="flex flex-wrap items-center gap-1">
                  <StagePill stage={p.stage} />
                  <StaleBadge stale={p.stale} compact />
                </span>
              </td>
              <td className="px-3 py-2.5 text-right font-medium tabular">{formatCurrency(p.value, currency)}</td>
              <td className="px-3 py-2.5">
                <ScoreBadge score={p.score} />
              </td>
              <td className={cn('px-3 py-2.5 text-xs tabular', p.expectedCloseDate && p.stale?.reason === 'close_date_passed' ? 'font-medium text-rose-600 dark:text-rose-400' : 'text-fg-muted')}>
                {p.expectedCloseDate ? formatShortDate(p.expectedCloseDate) : '—'}
              </td>
              <td className={cn('px-3 py-2.5 text-xs tabular', p.nextFollowUpAt && new Date(p.nextFollowUpAt) < new Date() ? 'font-medium text-rose-600 dark:text-rose-400' : 'text-fg-muted')}>
                {p.nextFollowUpAt ? formatRelativeTime(p.nextFollowUpAt) : '—'}
              </td>
              <td className="px-3 py-2.5 text-xs text-fg-muted">{p.lastContactedAt ? formatRelativeTime(p.lastContactedAt) : 'Never'}</td>
              <td className="px-3 py-2.5 text-xs text-fg-muted">{SOURCE_LABELS[p.source]}</td>
            </motion.tr>
          ))}
        </tbody>
      </table>
      <ShowMore list={page} pageSize={100} noun="prospects" />
      <p className="sr-only">Stages: {PROSPECT_STAGES.map((s) => STAGE_META[s].label).join(', ')}</p>
    </div>
  )
}
