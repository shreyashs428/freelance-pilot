import { ArrowUp, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Tooltip } from '@/components/ui'
import { MAX_CHAT_MESSAGE_CHARS } from '@/lib/constants'
import { cn, isComposingKey } from '@/lib/utils'

export function ChatInput({
  onSend,
  onStop,
  streaming,
  autoFocus,
  placeholder = 'Ask anything about your work…',
  compact,
}: {
  onSend: (text: string) => void
  onStop: () => void
  streaming: boolean
  autoFocus?: boolean
  placeholder?: string
  compact?: boolean
}) {
  const [value, setValue] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }, [value])

  useEffect(() => {
    if (autoFocus) requestAnimationFrame(() => ref.current?.focus())
  }, [autoFocus])

  const length = value.trim().length
  const tooLong = length > MAX_CHAT_MESSAGE_CHARS
  const send = () => {
    const text = value.trim()
    // The API refuses longer messages: keep the text in the box (instead of losing it to an error) until it is shortened.
    if (!text || streaming || text.length > MAX_CHAT_MESSAGE_CHARS) return
    onSend(text)
    setValue('')
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
      className={cn(
        'flex items-end gap-2 rounded-2xl border border-border bg-surface p-1.5 pl-3.5 shadow-soft transition-[border-color,box-shadow] focus-within:border-accent/60 focus-within:shadow-glow',
        compact && 'rounded-xl',
      )}
    >
      <label htmlFor="copilot-input" className="sr-only">
        Message Copilot
      </label>
      <textarea
        id="copilot-input"
        ref={ref}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !isComposingKey(e)) {
            e.preventDefault()
            send()
          }
        }}
        rows={1}
        placeholder={placeholder}
        aria-invalid={tooLong || undefined}
        aria-describedby={length > MAX_CHAT_MESSAGE_CHARS * 0.9 ? 'copilot-input-count' : undefined}
        className="max-h-[200px] min-h-9 flex-1 resize-none bg-transparent py-2 text-sm leading-relaxed outline-none placeholder:text-fg-subtle"
      />
      {length > MAX_CHAT_MESSAGE_CHARS * 0.9 && (
        <span id="copilot-input-count" aria-live="polite" className={cn('shrink-0 self-center text-[11px] tabular-nums', tooLong ? 'font-medium text-rose-600 dark:text-rose-400' : 'text-fg-subtle')}>
          {length.toLocaleString()} / {MAX_CHAT_MESSAGE_CHARS.toLocaleString()}
          {tooLong && <span className="sr-only"> characters, too long to send</span>}
        </span>
      )}
      {streaming ? (
        <Tooltip content="Stop generating">
          <button type="button" onClick={onStop} aria-label="Stop generating" className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-fg text-bg transition-transform hover:scale-105 active:scale-95">
            <Square className="size-3.5 fill-current" />
          </button>
        </Tooltip>
      ) : (
        <button
          type="submit"
          disabled={!value.trim() || tooLong}
          aria-label="Send message"
          className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-gradient text-white transition-[transform,opacity] hover:scale-105 active:scale-95 disabled:scale-100 disabled:opacity-40"
        >
          <ArrowUp className="size-4" strokeWidth={2.5} />
        </button>
      )}
    </form>
  )
}
