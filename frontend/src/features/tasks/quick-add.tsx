import { CalendarDays, CornerDownLeft, Flag, Hash, Plus } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useRef, useState } from 'react'
import { Kbd, Spinner } from '@/components/ui'
import { PRIORITY_META } from '@/lib/constants'
import { formatDue } from '@/lib/format'
import { parseQuickAdd } from '@/lib/quick-add'
import { cn, isComposingKey } from '@/lib/utils'
import type { ID, TaskStatus } from '@/types'
import { useCreateTask } from './hooks'

/** Quick-add bar: `Send invoice !high @tomorrow #billing`. */
export function QuickAdd({ defaults, className, placeholder }: { defaults?: { status?: TaskStatus; projectId?: ID; prospectId?: ID }; className?: string; placeholder?: string }) {
  const [value, setValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const create = useCreateTask({ silent: true })
  const parsed = useMemo(() => parseQuickAdd(value), [value])
  const hasTokens = !!(parsed.priority || parsed.dueDate || parsed.tags.length)

  // The text stays in the box until the server answers, so a second Enter meanwhile must not add it twice.
  const inFlight = useRef(false)
  const submit = () => {
    if (!parsed.title || inFlight.current) return
    inFlight.current = true
    create.mutate(
      { title: parsed.title, priority: parsed.priority, dueDate: parsed.dueDate ?? null, tags: parsed.tags, ...defaults },
      {
        onSuccess: () => {
          setValue('')
          inputRef.current?.focus()
        },
        onSettled: () => {
          inFlight.current = false
        },
      },
    )
  }

  return (
    <div className={cn('group rounded-xl border border-border bg-surface shadow-soft transition-[border-color,box-shadow] focus-within:border-accent/60 focus-within:shadow-glow', className)}>
      <div className="flex items-center gap-2 px-3">
        {create.isPending ? <Spinner className="text-accent" /> : <Plus className="size-4 text-fg-subtle group-focus-within:text-accent" />}
        <input
          ref={inputRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (isComposingKey(e)) return
            if (e.key === 'Enter') {
              e.preventDefault()
              submit()
            } else if (e.key === 'Escape') {
              setValue('')
              inputRef.current?.blur()
            }
          }}
          placeholder={placeholder ?? 'Add a task…  try “Send invoice !high @tomorrow #billing”'}
          aria-label="Quick add task. Use !priority, @date and #tag."
          maxLength={300}
          className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-fg-subtle"
        />
        {value && (
          <span className="hidden items-center gap-1 text-[11px] text-fg-subtle sm:flex">
            <Kbd>
              <CornerDownLeft className="size-3" />
            </Kbd>
            to add
          </span>
        )}
      </div>
      <AnimatePresence initial={false}>
        {hasTokens && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-3 py-2" aria-live="polite">
              {parsed.priority && (
                <span className={cn('inline-flex h-5 items-center gap-1 rounded-full px-2 text-[11px] font-medium ring-1 ring-inset', PRIORITY_META[parsed.priority].className)}>
                  <Flag className="size-3" /> {PRIORITY_META[parsed.priority].label}
                </span>
              )}
              {parsed.dueDate && (
                <span className="inline-flex h-5 items-center gap-1 rounded-full bg-accent-soft px-2 text-[11px] font-medium text-accent">
                  <CalendarDays className="size-3" /> {formatDue(parsed.dueDate).label}
                </span>
              )}
              {parsed.tags.map((t) => (
                <span key={t} className="inline-flex h-5 items-center gap-0.5 rounded-full bg-surface-2 px-2 text-[11px] font-medium text-fg-muted">
                  <Hash className="size-3" />
                  {t}
                </span>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
