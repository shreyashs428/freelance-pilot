import { Ban, Check, ShieldAlert } from 'lucide-react'
import { motion } from 'motion/react'
import { Button } from '@/components/ui'
import { toolLabel } from '@/lib/tools'
import { cn } from '@/lib/utils'
import type { ConfirmRequest } from './chat-reducer'

const STATE_LABEL: Record<Exclude<ConfirmRequest['state'], 'pending'>, string> = {
  approved: 'Approved',
  cancelled: 'Cancelled',
  expired: 'No longer pending',
}

/** A destructive agent step waiting for the user's explicit approval. */
export function ConfirmCard({ confirm, onRespond, disabled }: { confirm: ConfirmRequest; onRespond: (approved: boolean) => void; disabled?: boolean }) {
  const pending = confirm.state === 'pending'
  const entries = Object.entries(confirm.input ?? {}).filter(([, v]) => v !== null && v !== undefined && v !== '')
  return (
    <motion.div
      initial={{ opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 400, damping: 30 }}
      className={cn('overflow-hidden rounded-xl border', pending ? 'border-amber-500/40 bg-amber-500/[0.06]' : 'border-border bg-surface-2/50')}
      role="group"
      aria-label="Confirmation required"
    >
      <div className="flex items-start gap-3 p-3">
        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', pending ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400' : 'bg-surface-3 text-fg-subtle')}>
          <ShieldAlert className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">Needs your approval · {toolLabel(confirm.name, 'pending')}</p>
          <p className="mt-0.5 text-[13px] font-medium text-fg">{confirm.summary}</p>
          {entries.length > 0 && (
            <dl className="mt-2 space-y-0.5 text-[11px]">
              {entries.slice(0, 5).map(([k, v]) => (
                <div key={k} className="flex gap-2">
                  <dt className="text-fg-subtle">{k}</dt>
                  <dd className="truncate font-mono text-fg-muted">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
      <div className="flex items-center justify-end gap-2 border-t border-border/70 px-3 py-2">
        {pending ? (
          <>
            <Button size="sm" variant="ghost" leftIcon={<Ban />} onClick={() => onRespond(false)} disabled={disabled}>
              Cancel
            </Button>
            <Button size="sm" variant="danger" leftIcon={<Check />} onClick={() => onRespond(true)} disabled={disabled}>
              Approve
            </Button>
          </>
        ) : (
          <span className={cn('inline-flex items-center gap-1 text-xs font-medium', confirm.state === 'approved' ? 'text-emerald-600 dark:text-emerald-400' : 'text-fg-subtle')}>
            {confirm.state === 'approved' ? <Check className="size-3.5" /> : <Ban className="size-3.5" />}
            {STATE_LABEL[confirm.state as keyof typeof STATE_LABEL]}
          </span>
        )}
      </div>
    </motion.div>
  )
}
