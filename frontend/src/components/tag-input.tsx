import { X } from 'lucide-react'
import { useState } from 'react'
import { cn, isComposingKey } from '@/lib/utils'
import { controlClasses, useField } from './ui/field'

/** Chip-style tag editor: Enter/comma adds, Backspace removes the last tag. */
export function TagInput({ value, onChange, placeholder = 'Add tag…', className }: { value: string[]; onChange: (tags: string[]) => void; placeholder?: string; className?: string }) {
  const [draft, setDraft] = useState('')
  const field = useField()
  const add = (raw: string) => {
    const tags = raw
      .split(',')
      .map((t) => t.trim().replace(/^#/, '').toLowerCase())
      .filter(Boolean)
    const next = [...value]
    for (const t of tags) if (!next.includes(t)) next.push(t)
    if (next.length !== value.length) onChange(next)
    setDraft('')
  }
  return (
    <div className={cn(controlClasses, 'flex min-h-9 flex-wrap items-center gap-1 px-1.5 py-1 focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/20', className)}>
      {value.map((t) => (
        <span key={t} className="inline-flex h-6 items-center gap-1 rounded-md bg-surface-2 pl-2 pr-1 text-xs font-medium text-fg-muted">
          #{t}
          <button type="button" onClick={() => onChange(value.filter((x) => x !== t))} className="rounded p-0.5 hover:bg-surface-3 hover:text-fg" aria-label={`Remove tag ${t}`}>
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        id={field?.id}
        aria-describedby={field?.describedBy}
        value={draft}
        onChange={(e) => {
          const v = e.target.value
          if (v.includes(',')) add(v)
          else setDraft(v)
        }}
        onKeyDown={(e) => {
          if (isComposingKey(e)) return
          if (e.key === 'Enter' && draft.trim()) {
            e.preventDefault()
            add(draft)
          } else if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1))
        }}
        onBlur={() => draft.trim() && add(draft)}
        placeholder={value.length ? '' : placeholder}
        className="h-6 min-w-20 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-fg-subtle"
      />
    </div>
  )
}
