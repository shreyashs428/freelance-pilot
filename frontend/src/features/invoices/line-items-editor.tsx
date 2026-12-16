import { Clock, Plus, Trash2 } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { Button, Input, Tooltip } from '@/components/ui'
import { formatCurrency, formatDuration } from '@/lib/format'
import { cn } from '@/lib/utils'
import { draftAmount, newLine, type LineDraft } from './lines'

/** Editable invoice lines with animated add/remove. Time lines show the tracked minutes they came from. */
export function LineItemsEditor({ lines, onChange, currency, errors }: { lines: LineDraft[]; onChange: (lines: LineDraft[]) => void; currency: string; errors?: Record<string, string> }) {
  const update = (key: string, patch: Partial<LineDraft>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const remove = (key: string) => onChange(lines.filter((l) => l.key !== key))
  return (
    <div>
      <div className="hidden grid-cols-[1fr_88px_112px_104px_32px] gap-2 px-1 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-fg-subtle sm:grid">
        <span>Description</span>
        <span className="text-right">Qty / hrs</span>
        <span className="text-right">Unit price</span>
        <span className="text-right">Amount</span>
        <span />
      </div>
      <ul className="space-y-2">
        <AnimatePresence initial={false}>
          {lines.map((l, i) => (
            <motion.li
              key={l.key}
              layout="position"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18 }}
              className="overflow-hidden"
            >
              <div className={cn('grid grid-cols-[1fr_auto] items-start gap-2 rounded-xl border border-transparent p-1 sm:grid-cols-[1fr_88px_112px_104px_32px] sm:items-center', errors?.[l.key] && 'border-rose-500/40 bg-rose-500/5')}>
                <div className="col-span-2 flex items-center gap-2 sm:col-span-1">
                  {l.source === 'time' ? (
                    <Tooltip content={`Billed from ${formatDuration(l.minutes ?? 0)} of tracked time`}>
                      <span className="hidden size-5 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent sm:flex" role="img" aria-label="Tracked time line">
                        <Clock className="size-3" />
                      </span>
                    </Tooltip>
                  ) : (
                    <span className="hidden w-5 shrink-0 text-center text-[11px] tabular text-fg-subtle sm:block" aria-hidden="true">
                      {i + 1}
                    </span>
                  )}
                  <Input
                    inputSize="sm"
                    value={l.description}
                    onChange={(e) => update(l.key, { description: e.target.value })}
                    placeholder="Describe the work or item"
                    aria-label={`Line ${i + 1} description`}
                    aria-invalid={!!errors?.[l.key] || undefined}
                    aria-describedby={errors?.[l.key] ? `${l.key}-error` : undefined}
                    maxLength={500}
                  />
                </div>
                <Input inputSize="sm" type="number" inputMode="decimal" min={0} step="0.25" value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} aria-label={`Line ${i + 1} quantity`} className="text-right tabular" />
                <Input inputSize="sm" type="number" inputMode="decimal" min={0} step="0.01" value={l.unitPrice} onChange={(e) => update(l.key, { unitPrice: e.target.value })} placeholder="0.00" aria-label={`Line ${i + 1} unit price`} className="text-right tabular" />
                <span className="self-center text-right text-[13px] font-semibold tabular">{formatCurrency(draftAmount(l), currency, { cents: true })}</span>
                <Button size="icon-xs" variant="ghost" aria-label={`Remove line ${i + 1}`} className="justify-self-end text-fg-subtle hover:text-rose-500" onClick={() => remove(l.key)}>
                  <Trash2 />
                </Button>
              </div>
              {errors?.[l.key] && (
                <p id={`${l.key}-error`} role="alert" className="px-2 pb-1 text-xs text-rose-600 dark:text-rose-400">
                  {errors[l.key]}
                </p>
              )}
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      <Button size="sm" variant="ghost" leftIcon={<Plus />} className="mt-2" onClick={() => onChange([...lines, newLine()])}>
        Add line
      </Button>
    </div>
  )
}
