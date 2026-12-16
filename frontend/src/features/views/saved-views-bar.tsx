import { Bookmark, BookmarkPlus, Check, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Button, Tooltip } from '@/components/ui'
import { cn } from '@/lib/utils'
import type { ViewScope } from '@/types'
import { useCreateView, useDeleteView, useSavedViews } from './hooks'
import { applyFilters, currentFilters, hasFilters, sameFilters } from './saved-views'

/**
 * One-click filter presets above a list. The active view is detected from the URL, so a view is
 * also just a shareable link. "Save view" appears once the current filters don't match one.
 */
export function SavedViewsBar({ scope, className }: { scope: ViewScope; className?: string }) {
  const [params, setParams] = useSearchParams()
  const views = useSavedViews(scope)
  const create = useCreateView(scope)
  const remove = useDeleteView(scope)
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  const current = currentFilters(scope, params)
  const active = (views.data ?? []).find((v) => sameFilters(v.filters, current))
  const filtered = hasFilters(current)
  const canSave = filtered && !active

  const apply = (filters: Record<string, string>) => setParams(applyFilters(scope, params, filters), { replace: true })
  const save = () => {
    const trimmed = name.trim()
    if (!trimmed) return
    create.mutate(
      { name: trimmed, filters: current },
      {
        onSuccess: () => {
          setNaming(false)
          setName('')
        },
      },
    )
  }

  if (!views.data?.length && !canSave) return null

  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)} role="toolbar" aria-label="Saved views">
      <button
        type="button"
        onClick={() => apply({})}
        aria-pressed={!filtered}
        className={cn('h-7 rounded-full px-3 text-xs font-medium transition-colors', !filtered ? 'bg-fg text-bg' : 'text-fg-muted ring-1 ring-inset ring-border hover:text-fg')}
      >
        All
      </button>
      <AnimatePresence initial={false}>
        {(views.data ?? []).map((v) => {
          const on = active?.id === v.id
          return (
            <motion.span key={v.id} layout initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} className="group relative inline-flex">
              <button
                type="button"
                onClick={() => apply(on ? {} : v.filters)}
                aria-pressed={on}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-full pl-2.5 pr-3 text-xs font-medium transition-colors',
                  on ? 'bg-accent text-white shadow-glow' : 'bg-surface text-fg-muted ring-1 ring-inset ring-border hover:text-fg',
                )}
              >
                <Bookmark className={cn('size-3', on && 'fill-current')} aria-hidden="true" />
                {v.name}
              </button>
              <button
                type="button"
                onClick={() => remove.mutate(v)}
                aria-label={`Delete view ${v.name}`}
                className="absolute -right-1 -top-1 hidden size-4 place-items-center rounded-full bg-surface text-fg-subtle shadow-soft ring-1 ring-border hover:text-rose-500 group-hover:grid group-focus-within:grid"
              >
                <X className="size-2.5" />
              </button>
            </motion.span>
          )
        })}
      </AnimatePresence>
      {canSave &&
        (naming ? (
          <motion.form
            initial={{ opacity: 0, width: 0 }}
            animate={{ opacity: 1, width: 'auto' }}
            onSubmit={(e) => {
              e.preventDefault()
              save()
            }}
            className="flex h-7 items-center gap-1 overflow-hidden rounded-full bg-surface pl-3 pr-0.5 ring-1 ring-inset ring-accent/50"
          >
            <input
              ref={inputRef}
              autoFocus
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setNaming(false)}
              placeholder="Name this view"
              aria-label="View name"
              className="w-32 bg-transparent text-xs outline-none"
            />
            <Button type="submit" size="icon-xs" variant="ghost" aria-label="Save view" loading={create.isPending} disabled={!name.trim()} className="size-6 rounded-full">
              <Check />
            </Button>
          </motion.form>
        ) : (
          <Tooltip content="Save these filters as a view">
            <Button size="xs" variant="ghost" leftIcon={<BookmarkPlus />} onClick={() => setNaming(true)} className="rounded-full">
              Save view
            </Button>
          </Tooltip>
        ))}
    </div>
  )
}
