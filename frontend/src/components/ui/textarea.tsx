import { useLayoutEffect, useRef, type ComponentProps } from 'react'
import { cn } from '@/lib/utils'
import { controlClasses, useField } from './field'

export interface TextareaProps extends ComponentProps<'textarea'> {
  autoGrow?: boolean
  maxHeight?: number
}

export function Textarea({ className, autoGrow, maxHeight = 320, id, value, ref, ...props }: TextareaProps) {
  const field = useField()
  const inner = useRef<HTMLTextAreaElement | null>(null)

  useLayoutEffect(() => {
    if (!autoGrow || !inner.current) return
    const el = inner.current
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`
  }, [value, autoGrow, maxHeight])

  return (
    <textarea
      ref={(node) => {
        inner.current = node
        if (typeof ref === 'function') ref(node)
        else if (ref) ref.current = node
      }}
      id={id ?? field?.id}
      aria-describedby={field?.describedBy}
      aria-invalid={field?.invalid || undefined}
      aria-required={field?.required || undefined}
      value={value}
      className={cn(controlClasses, 'min-h-20 resize-y py-2 leading-relaxed', autoGrow && 'resize-none overflow-y-auto', className)}
      {...props}
    />
  )
}
