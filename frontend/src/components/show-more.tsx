import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui'
import { cn } from '@/lib/utils'
import type { ProgressiveList } from '@/hooks/use-progressive-list'

/** Footer for a progressively rendered list: "Showing 50 of 312 · Show 50 more · Show all". */
export function ShowMore({ list, pageSize = 50, noun = 'items', className }: { list: ProgressiveList<unknown>; pageSize?: number; noun?: string; className?: string }) {
  if (!list.hasMore) return null
  const next = Math.min(pageSize, list.remaining)
  return (
    <div className={cn('flex flex-wrap items-center justify-center gap-2 py-3 text-xs text-fg-subtle print:hidden', className)}>
      <span aria-live="polite">
        Showing {list.visible.length} of {list.total} {noun}
      </span>
      <Button size="xs" variant="secondary" leftIcon={<ChevronDown />} onClick={list.showMore}>
        Show {next} more
      </Button>
      {list.remaining > pageSize && (
        <Button size="xs" variant="ghost" onClick={list.showAll}>
          Show all
        </Button>
      )}
    </div>
  )
}
