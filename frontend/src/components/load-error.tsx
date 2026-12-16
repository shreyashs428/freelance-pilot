import { RotateCw } from 'lucide-react'
import { Button, Card, EmptyState } from '@/components/ui'
import { errorMessage } from '@/lib/api'

/**
 * A list or page whose request failed. Shown instead of the empty state, which would claim there is
 * nothing there ("Inbox zero", "No projects yet") when the data simply did not arrive.
 */
export function LoadError({ what, error, onRetry, className, bare }: { what: string; error: unknown; onRetry: () => void; className?: string; bare?: boolean }) {
  const body = (
      <div role="alert" className={bare ? className : undefined}>
        <EmptyState
          title={`Couldn’t load ${what}`}
          description={errorMessage(error, 'Check your connection and try again.')}
          action={
            <Button variant="secondary" leftIcon={<RotateCw />} onClick={onRetry}>
              Try again
            </Button>
          }
        />
      </div>
  )
  return bare ? body : <Card className={className}>{body}</Card>
}
