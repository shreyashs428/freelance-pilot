import { createContext, useContext, useId, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface FieldCtx {
  id: string
  describedBy?: string
  invalid: boolean
  /** Exposed to assistive technology as `aria-required` (the visual asterisk is `aria-hidden`). */
  required: boolean
}

const FieldContext = createContext<FieldCtx | null>(null)
export const useField = () => useContext(FieldContext)

export interface FieldProps {
  label?: ReactNode
  hint?: ReactNode
  error?: string | null
  className?: string
  children: ReactNode
  required?: boolean
  srOnlyLabel?: boolean
  id?: string
}

/** Label + control + hint/error wiring (id, aria-describedby, aria-invalid). */
export function Field({ label, hint, error, className, children, required, srOnlyLabel, id }: FieldProps) {
  const autoId = useId()
  const fieldId = id ?? autoId
  const hintId = hint ? `${fieldId}-hint` : undefined
  const errorId = error ? `${fieldId}-error` : undefined
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined
  return (
    <FieldContext.Provider value={{ id: fieldId, describedBy, invalid: !!error, required: !!required }}>
      <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
        {label && (
          <label htmlFor={fieldId} className={cn('text-[13px] font-medium text-fg', srOnlyLabel && 'sr-only')}>
            {label}
            {required && <span className="ml-0.5 text-rose-500" aria-hidden="true">*</span>}
          </label>
        )}
        {children}
        {hint && !error && (
          <p id={hintId} className="text-xs text-fg-subtle">
            {hint}
          </p>
        )}
        {error && (
          <p id={errorId} role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}
      </div>
    </FieldContext.Provider>
  )
}

export const controlClasses =
  'w-full min-w-0 rounded-lg border border-border bg-surface px-3 text-sm text-fg shadow-[0_1px_2px_rgb(0_0_0/0.03)] transition-[border-color,box-shadow] duration-150 placeholder:text-fg-subtle hover:border-border-strong focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/20 disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-rose-500 aria-[invalid=true]:focus:ring-rose-500/20'
