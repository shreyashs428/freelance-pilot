import { ChevronDown } from 'lucide-react'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'
import { controlClasses, useField } from './field'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

export interface SelectProps extends Omit<ComponentProps<'select'>, 'children'> {
  options: SelectOption[]
  placeholder?: string
  selectSize?: 'sm' | 'md' | 'lg'
}

const heights = { sm: 'h-8 text-[13px]', md: 'h-9', lg: 'h-11' }

/** Styled native select: accessible, mobile-friendly, keyboard-native. */
export function Select({ options, placeholder, className, selectSize = 'md', id, ...props }: SelectProps) {
  const field = useField()
  return (
    <div className={cn('relative min-w-0', className)}>
      <select
        id={id ?? field?.id}
        aria-describedby={field?.describedBy}
        aria-invalid={field?.invalid || undefined}
        aria-required={field?.required || undefined}
        className={cn(controlClasses, heights[selectSize], 'cursor-pointer appearance-none pr-8')}
        {...props}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" />
    </div>
  )
}
