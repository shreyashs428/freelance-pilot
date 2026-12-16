import { ArrowLeftRight, Copy, GitMerge, Users } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Avatar, Badge, Button, Dialog, EmptyState, Skeleton } from '@/components/ui'
import { SOURCE_LABELS, STAGE_META } from '@/lib/constants'
import { formatCurrency, formatRelativeTime, formatShortDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { MERGE_FIELDS, type DuplicateGroup, type MergeChoice, type MergeField, type Prospect } from '@/types'
import { useDuplicateProspects, useMergeProspects } from './hooks'
import { isEmpty, mergeConflicts } from './merge-utils'

const FIELD_LABEL: Record<MergeField, string> = {
  name: 'Name',
  company: 'Company',
  email: 'Email',
  phone: 'Phone',
  website: 'Website',
  source: 'Source',
  stage: 'Stage',
  value: 'Deal value',
  probability: 'Probability',
  expectedCloseDate: 'Expected close',
  lostReason: 'Lost reason',
}


function display(field: MergeField, v: unknown, currency: string) {
  if (isEmpty(v)) return '—'
  if (field === 'value') return formatCurrency(Number(v), currency)
  if (field === 'probability') return `${String(v)}%`
  if (field === 'stage') return STAGE_META[v as Prospect['stage']].label
  if (field === 'source') return SOURCE_LABELS[v as Prospect['source']]
  if (field === 'expectedCloseDate') return formatShortDate(String(v))
  return String(v)
}

function RecordCard({ p, role, onPick, active }: { p: Prospect; role: 'keep' | 'merge'; onPick: () => void; active: boolean }) {
  const currency = useAuthStore((s) => s.user?.currency ?? 'USD')
  return (
    <motion.button
      layout
      type="button"
      onClick={onPick}
      aria-pressed={active}
      className={cn(
        'flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors',
        active ? 'border-accent bg-accent-soft shadow-glow' : 'border-border hover:border-border-strong',
      )}
    >
      <Avatar name={p.name} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-[13px] font-semibold">{p.name}</span>
          <Badge tone={role === 'keep' ? 'success' : 'neutral'}>{role === 'keep' ? 'Keep' : 'Merge in'}</Badge>
        </span>
        <span className="block truncate text-[11px] text-fg-subtle">{[p.company, p.email].filter(Boolean).join(' · ') || '—'}</span>
        <span className="mt-1 block text-[11px] text-fg-subtle">
          {STAGE_META[p.stage].label} · {formatCurrency(p.value, currency)} · added {formatRelativeTime(p.createdAt)}
        </span>
      </span>
    </motion.button>
  )
}

/** Side-by-side merge of two prospects with per-field choices. */
export function MergePanel({ group, initialTargetId, onDone, onCancel }: { group: DuplicateGroup; initialTargetId?: string; onDone: (keptId: string) => void; onCancel?: () => void }) {
  const currency = useAuthStore((s) => s.user?.currency ?? 'USD')
  // Default target: the record the user came from, else the oldest (usually the one with history).
  const byAge = useMemo(() => [...group.prospects].sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [group])
  const [targetId, setTargetId] = useState(initialTargetId ?? byAge[0].id)
  const others = group.prospects.filter((p) => p.id !== targetId)
  const [sourceId, setSourceId] = useState(others[0]?.id)
  const target = group.prospects.find((p) => p.id === targetId)!
  const source = others.find((p) => p.id === sourceId) ?? others[0]
  const [choices, setChoices] = useState<Partial<Record<MergeField, MergeChoice>>>({})
  const merge = useMergeProspects()
  const conflicts = source ? mergeConflicts(target, source) : []
  const filled = source ? MERGE_FIELDS.filter((f) => isEmpty(target[f]) && !isEmpty(source[f])) : []

  const swap = () => {
    if (!source) return
    setTargetId(source.id)
    setSourceId(target.id)
    setChoices({})
  }

  if (!source) return null
  return (
    <div className="space-y-4">
      <div className="grid items-center gap-2 sm:grid-cols-[1fr_auto_1fr]">
        <RecordCard p={target} role="keep" active onPick={() => undefined} />
        <Button size="icon-sm" variant="ghost" onClick={swap} aria-label="Swap which record to keep" className="mx-auto">
          <ArrowLeftRight />
        </Button>
        <div className="space-y-2">
          {others.map((o) => (
            <RecordCard key={o.id} p={o} role="merge" active={o.id === source.id} onPick={() => setSourceId(o.id)} />
          ))}
        </div>
      </div>

      {conflicts.length > 0 ? (
        <div className="rounded-xl border border-border">
          <p className="border-b border-border px-3 py-2 text-[13px] font-medium">Choose which value to keep</p>
          <ul className="divide-y divide-border">
            {conflicts.map((f) => {
              const choice = choices[f] ?? 'target'
              return (
                <li key={f} className="grid grid-cols-[7rem_1fr_1fr] items-center gap-2 px-3 py-2 text-[13px]" data-conflict={f}>
                  <span className="text-xs text-fg-subtle">{FIELD_LABEL[f]}</span>
                  {(['target', 'source'] as const).map((side) => (
                    <label key={side} className={cn('flex min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 transition-colors', choice === side ? 'bg-accent-soft text-fg' : 'text-fg-muted hover:bg-surface-2')}>
                      <input type="radio" name={`merge-${f}`} checked={choice === side} onChange={() => setChoices((c) => ({ ...c, [f]: side }))} className="accent-indigo-500" />
                      <span className="truncate">{display(f, (side === 'target' ? target : source)[f], currency)}</span>
                    </label>
                  ))}
                </li>
              )
            })}
          </ul>
        </div>
      ) : (
        <p className="rounded-xl bg-surface-2/50 px-3 py-2 text-[13px] text-fg-muted">No conflicting fields: nothing to choose.</p>
      )}

      <ul className="space-y-1 text-xs text-fg-subtle">
        {filled.length > 0 && <li>Fills in {filled.map((f) => FIELD_LABEL[f].toLowerCase()).join(', ')} from the duplicate.</li>}
        <li>Activities, follow-ups, tasks, projects, documents and invoices move to {target.name}; tags are combined and notes appended.</li>
        <li>The duplicate is deleted. This can’t be undone.</li>
      </ul>

      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Back
          </Button>
        )}
        <Button
          variant="primary"
          leftIcon={<GitMerge />}
          loading={merge.isPending}
          onClick={() => {
            const fields = Object.fromEntries(Object.entries(choices).filter(([, v]) => v === 'source')) as Partial<Record<MergeField, MergeChoice>>
            merge.mutate({ targetId: target.id, sourceId: source.id, fields }, { onSuccess: (p) => onDone(p.id) })
          }}
        >
          Merge into {target.name}
        </Button>
      </div>
    </div>
  )
}

/** Lists duplicate groups and opens the merge panel for one. */
export function DuplicatesDialog({ open, onClose, focusId }: { open: boolean; onClose: () => void; focusId?: string }) {
  const dups = useDuplicateProspects(open)
  const navigate = useNavigate()
  const groups = useMemo(() => (dups.data ?? []).filter((g) => !focusId || g.prospects.some((p) => p.id === focusId)), [dups.data, focusId])
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const keyOf = (g: DuplicateGroup) => g.prospects.map((p) => p.id).join(':')
  const active = groups.find((g) => keyOf(g) === activeKey) ?? (focusId && groups.length === 1 ? groups[0] : null)

  return (
    <Dialog
      open={open}
      onClose={() => {
        setActiveKey(null)
        onClose()
      }}
      title={active ? 'Merge duplicates' : 'Possible duplicates'}
      description={active ? active.label : 'Prospects that look like the same person or company.'}
      size="lg"
    >
      <div className="p-5">
        {dups.isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-16 w-full rounded-xl" />
          </div>
        ) : groups.length === 0 ? (
          <EmptyState icon={<Users />} title="No duplicates" description="Your pipeline is clean." />
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            {active ? (
              <motion.div key={keyOf(active)} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }}>
                <MergePanel
                  group={active}
                  initialTargetId={focusId}
                  onCancel={groups.length > 1 || !focusId ? () => setActiveKey(null) : undefined}
                  onDone={(id) => {
                    setActiveKey(null)
                    onClose()
                    navigate(`/prospects/${id}`)
                  }}
                />
              </motion.div>
            ) : (
              <motion.ul key="list" className="space-y-2" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                {groups.map((g, i) => (
                  <motion.li
                    key={keyOf(g)}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0, transition: { delay: i * 0.04 } }}
                    className="flex items-center gap-3 rounded-xl border border-border p-3"
                  >
                    <span className="flex -space-x-2">
                      {g.prospects.slice(0, 3).map((p) => (
                        <Avatar key={p.id} name={p.name} size="sm" className="ring-2 ring-surface" />
                      ))}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">{g.prospects.map((p) => p.company ?? p.name).join(' · ')}</span>
                      <span className="block text-[11px] text-fg-subtle">
                        <Copy className="mr-1 inline size-3" />
                        {g.label} · {g.prospects.length} records
                      </span>
                    </span>
                    <Button size="sm" variant="subtle" leftIcon={<GitMerge />} onClick={() => setActiveKey(keyOf(g))}>
                      Review
                    </Button>
                  </motion.li>
                ))}
              </motion.ul>
            )}
          </AnimatePresence>
        )}
      </div>
    </Dialog>
  )
}
