import { Repeat } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useId, useMemo, useState } from 'react'
import { Input, Select } from '@/components/ui'
import { formatShortDate } from '@/lib/format'
import { useToday } from '@/hooks/use-today'
import { describeRecurrence, normalizeRecurrence, presetOf, ruleForPreset, upcomingDates, WEEKDAY_SHORT, type RecurrencePreset } from '@/lib/recurrence'
import { cn } from '@/lib/utils'
import type { ISODate, RecurrenceFreq, RecurrenceInput } from '@/types'

const PRESETS: { value: RecurrencePreset; label: string }[] = [
  { value: 'none', label: 'Does not repeat' },
  { value: 'daily', label: 'Every day' },
  { value: 'weekdays', label: 'Every weekday (Mon–Fri)' },
  { value: 'weekly', label: 'Every week' },
  { value: 'biweekly', label: 'Every 2 weeks' },
  { value: 'monthly', label: 'Every month' },
  { value: 'custom', label: 'Custom…' },
]

const UNIT: Record<RecurrenceFreq, string> = { daily: 'day(s)', weekly: 'week(s)', monthly: 'month(s)' }

/**
 * Repeat rule editor: presets for the common cases and a compact custom editor (interval, weekdays,
 * day of month, end date) with a live preview of the next dates. Emits `null` for "does not repeat".
 */
export function RecurrencePicker({ value, dueDate, onChange, className }: { value: RecurrenceInput | null; dueDate: ISODate | null; onChange: (rule: RecurrenceInput | null) => void; className?: string }) {
  const uid = useId()
  // "Custom" stays open while editing even if the rule happens to match a preset.
  const [customOpen, setCustomOpen] = useState(false)
  const preset: RecurrencePreset = customOpen && value ? 'custom' : presetOf(value)
  const today = useToday()

  const anchor = dueDate ?? today
  const rule = value ? normalizeRecurrence(value, anchor) : null
  const preview = useMemo(() => (rule ? upcomingDates(rule, anchor, 4) : []), [rule, anchor])
  const set = (patch: Partial<RecurrenceInput>) => rule && onChange({ ...rule, ...patch })

  return (
    <div className={cn('space-y-2', className)}>
      <Select
        aria-label="Repeat"
        value={preset}
        onChange={(e) => {
          const next = e.target.value as RecurrencePreset
          setCustomOpen(next === 'custom')
          onChange(next === 'custom' && value ? value : ruleForPreset(next, dueDate))
        }}
        options={PRESETS}
      />
      <AnimatePresence initial={false}>
        {preset === 'custom' && rule && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <div className="space-y-3 rounded-lg border border-border bg-surface-2/50 p-3">
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                <span className="text-fg-muted">Every</span>
                <Input
                  type="number"
                  min={1}
                  max={365}
                  inputSize="sm"
                  id={`${uid}-interval`}
                  aria-label="Repeat interval"
                  value={rule.interval}
                  onChange={(e) => set({ interval: Math.max(1, Math.min(365, Number(e.target.value) || 1)) })}
                  className="w-16"
                />
                <Select
                  selectSize="sm"
                  id={`${uid}-unit`}
                  aria-label="Repeat unit"
                  value={rule.freq}
                  onChange={(e) => {
                    const freq = e.target.value as RecurrenceFreq
                    onChange({ ...rule, freq, weekdays: freq === 'weekly' ? rule.weekdays : [], monthDay: freq === 'monthly' ? (rule.monthDay ?? Number(anchor.slice(8, 10))) : null })
                  }}
                  options={(['daily', 'weekly', 'monthly'] as const).map((f) => ({ value: f, label: UNIT[f] }))}
                  className="w-28"
                />
              </div>
              {rule.freq === 'weekly' && (
                <div className="flex flex-wrap gap-1" role="group" aria-label="Repeat on">
                  {WEEKDAY_SHORT.map((d, i) => {
                    const on = rule.weekdays.includes(i + 1)
                    return (
                      <button
                        key={d}
                        type="button"
                        aria-pressed={on}
                        onClick={() => set({ weekdays: on ? rule.weekdays.filter((w) => w !== i + 1) : [...rule.weekdays, i + 1] })}
                        className={cn(
                          'h-7 w-10 rounded-md text-xs font-medium ring-1 ring-inset transition-colors',
                          on ? 'bg-accent text-white ring-accent' : 'bg-surface text-fg-muted ring-border hover:text-fg',
                        )}
                      >
                        {d}
                      </button>
                    )
                  })}
                </div>
              )}
              {rule.freq === 'monthly' && (
                <label className="flex items-center gap-2 text-[13px] text-fg-muted">
                  On day
                  <Input type="number" min={1} max={31} inputSize="sm" id={`${uid}-day`} aria-label="Day of month" value={rule.monthDay ?? ''} onChange={(e) => set({ monthDay: Number(e.target.value) || null })} className="w-16" />
                </label>
              )}
              <label className="flex items-center gap-2 text-[13px] text-fg-muted">
                Ends
                <Input type="date" inputSize="sm" id={`${uid}-until`} aria-label="Repeat until" value={rule.until ?? ''} min={dueDate ?? undefined} onChange={(e) => set({ until: e.target.value || null })} className="w-40" />
                {!rule.until && <span className="text-xs text-fg-subtle">never</span>}
              </label>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {rule && (
        <p className="flex items-start gap-1.5 text-xs text-fg-subtle" aria-live="polite">
          <Repeat className="mt-0.5 size-3.5 shrink-0 text-accent" aria-hidden="true" />
          <span>
            <span className="font-medium text-fg-muted">{describeRecurrence(rule)}.</span>{' '}
            {preview.length > 0 ? `Upcoming: ${preview.map((d) => formatShortDate(d)).join(', ')}` : 'The series has already ended.'}
            {!dueDate && ' Starts today: set a due date to anchor it.'}
          </span>
        </p>
      )}
    </div>
  )
}
