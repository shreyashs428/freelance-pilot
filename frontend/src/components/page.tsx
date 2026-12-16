import type { ReactNode } from 'react'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { cn } from '@/lib/utils'

export function Page({ title, children, className, wide }: { title: string; children: ReactNode; className?: string; wide?: boolean }) {
  useDocumentTitle(title)
  return <div className={cn('mx-auto w-full px-4 pb-28 pt-5 sm:px-6 md:pb-10 lg:px-8 print:max-w-none print:p-0', wide ? 'max-w-[1600px]' : 'max-w-7xl', className)}>{children}</div>
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  eyebrow?: ReactNode
  className?: string
}) {
  return (
    <header className={cn('mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between', className)}>
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 text-xs font-medium text-fg-subtle">{eyebrow}</div>}
        <h1 className="truncate text-xl font-semibold tracking-tight text-fg sm:text-2xl">{title}</h1>
        {description && <p className="mt-1 text-sm text-fg-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}
