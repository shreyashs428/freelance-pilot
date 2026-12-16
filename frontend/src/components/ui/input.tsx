import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { controlClasses, useField } from './field'

export interface InputProps extends ComponentProps<'input'> {
  leftIcon?: ReactNode
  rightSlot?: ReactNode
  inputSize?: 'sm' | 'md' | 'lg'
}

const heights = { sm: 'h-8 text-[13px]', md: 'h-9', lg: 'h-11 text-[15px]' }

export function Input({ className, leftIcon, rightSlot, inputSize = 'md', id, ...props }: InputProps) {
  const field = useField()
  const input = (
    <input
      id={id ?? field?.id}
      aria-describedby={field?.describedBy}
      aria-invalid={field?.invalid || undefined}
      aria-required={field?.required || undefined}
      className={cn(controlClasses, heights[inputSize], leftIcon && 'pl-9', rightSlot && 'pr-10', !leftIcon && !rightSlot && className)}
      {...props}
    />
  )
  if (!leftIcon && !rightSlot) return input
  return (
    <div className={cn('relative flex items-center', className)}>
      {leftIcon && (
        <span className="pointer-events-none absolute left-3 text-fg-subtle [&_svg]:size-4" aria-hidden="true">
          {leftIcon}
        </span>
      )}
      {input}
      {rightSlot && <span className="absolute right-2 flex items-center">{rightSlot}</span>}
    </div>
  )
}
