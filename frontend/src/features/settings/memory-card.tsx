import { Brain, Pin, PinOff, Plus, Search, Sparkles, Trash2, User as UserIcon } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState, type FormEvent } from 'react'
import { Badge, Button, Card, CardHeader, ConfirmDialog, Input, Select, Skeleton, Tooltip, type BadgeTone } from '@/components/ui'
import { useClearMemories, useCreateMemory, useDeleteMemory, useMemories, useUpdateMemory } from '@/features/ai/hooks'
import { formatRelativeTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { Memory, MemoryCategory } from '@/types'

const MEMORY_CATEGORIES: { value: MemoryCategory; label: string; tone: BadgeTone }[] = [
  { value: 'preference', label: 'Preference', tone: 'accent' },
  { value: 'fact', label: 'Fact', tone: 'info' },
  { value: 'client', label: 'Client', tone: 'success' },
  { value: 'style', label: 'Writing style', tone: 'warning' },
  { value: 'other', label: 'Other', tone: 'neutral' },
]
const CATEGORY = Object.fromEntries(MEMORY_CATEGORIES.map((c) => [c.value, c])) as Record<MemoryCategory, (typeof MEMORY_CATEGORIES)[number]>

const iconBtn = 'flex size-7 items-center justify-center rounded-md text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg [&_svg]:size-3.5'

function MemoryRow({ m }: { m: Memory }) {
  const update = useUpdateMemory()
  const del = useDeleteMemory()
  const cat = CATEGORY[m.category] ?? CATEGORY.other
  return (
    <motion.li layout initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} className="group flex items-start gap-2 rounded-lg px-2 py-2 hover:bg-surface-2/60">
      <span className="mt-0.5 text-fg-subtle [&_svg]:size-3.5" aria-hidden="true">
        {m.source === 'agent' ? <Sparkles /> : <UserIcon />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] leading-snug text-fg">{m.content}</p>
        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-subtle">
          <Badge tone={cat.tone}>{cat.label}</Badge>
          {m.pinned && <Badge tone="accent">Pinned</Badge>}
          <span>
            {m.source === 'agent' ? 'Learned by copilot' : 'Added by you'} · {formatRelativeTime(m.updatedAt)}
          </span>
        </p>
      </div>
      <div className="flex shrink-0 gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
        <Tooltip content={m.pinned ? 'Unpin' : 'Pin (always used)'}>
          <button type="button" className={iconBtn} onClick={() => update.mutate({ id: m.id, pinned: !m.pinned })} aria-label={m.pinned ? `Unpin memory: ${m.content}` : `Pin memory: ${m.content}`}>
            {m.pinned ? <PinOff /> : <Pin />}
          </button>
        </Tooltip>
        <Tooltip content="Forget">
          <button type="button" className={cn(iconBtn, 'hover:text-rose-500')} onClick={() => del.mutate(m.id)} aria-label={`Forget memory: ${m.content}`}>
            <Trash2 />
          </button>
        </Tooltip>
      </div>
    </motion.li>
  )
}

/** Settings → what the copilot remembers about you across conversations (view, add, pin, forget). */
export function MemoryCard() {
  const memories = useMemories()
  const create = useCreateMemory()
  const clear = useClearMemories()
  const [content, setContent] = useState('')
  const [category, setCategory] = useState<MemoryCategory>('preference')
  const [q, setQ] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const all = memories.data ?? []
    return needle ? all.filter((m) => m.content.toLowerCase().includes(needle)) : all
  }, [memories.data, q])
  const total = memories.data?.length ?? 0

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const text = content.trim()
    if (text.length < 3) return
    create.mutate({ content: text, category }, { onSuccess: () => setContent('') })
  }

  return (
    <Card>
      <CardHeader
        title="Copilot memory"
        icon={<Brain />}
        description="Lasting facts and preferences the copilot uses in every conversation. It also saves new ones when you tell it something worth remembering."
        action={
          total > 0 ? (
            <Button size="xs" variant="ghost" onClick={() => setConfirmClear(true)}>
              Forget all
            </Button>
          ) : undefined
        }
      />
      <div className="space-y-3 px-4 pb-4 sm:px-5 sm:pb-5">
        <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row">
          <Input
            inputSize="sm"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="e.g. I invoice on the 1st of each month"
            aria-label="New memory"
            maxLength={500}
            className="flex-1"
          />
          <Select
            selectSize="sm"
            value={category}
            onChange={(e) => setCategory(e.target.value as MemoryCategory)}
            options={MEMORY_CATEGORIES.map(({ value, label }) => ({ value, label }))}
            aria-label="Memory category"
            className="sm:w-36"
          />
          <Button type="submit" size="sm" leftIcon={<Plus />} loading={create.isPending} disabled={content.trim().length < 3}>
            Add
          </Button>
        </form>
        {total > 6 && <Input inputSize="sm" leftIcon={<Search />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter memories" aria-label="Filter memories" />}
        {memories.isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : memories.isError ? (
          <p className="text-xs text-rose-600 dark:text-rose-400">Couldn’t load memories.</p>
        ) : list.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-fg-subtle">
            {total === 0 ? 'Nothing remembered yet. Add a preference above, or tell the copilot “remember that…”.' : 'No memories match.'}
          </p>
        ) : (
          <ul className="-mx-2 max-h-80 overflow-y-auto" aria-label="Memories">
            <AnimatePresence initial={false}>
              {list.map((m) => (
                <MemoryRow key={m.id} m={m} />
              ))}
            </AnimatePresence>
          </ul>
        )}
      </div>
      <ConfirmDialog
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        title="Forget everything?"
        description={`The copilot will forget all ${total} saved ${total === 1 ? 'memory' : 'memories'}. This can’t be undone.`}
        confirmLabel="Forget all"
        loading={clear.isPending}
        onConfirm={() => clear.mutate(undefined, { onSuccess: () => setConfirmClear(false) })}
      />
    </Card>
  )
}
