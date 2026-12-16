import { AlertTriangle, RotateCw } from 'lucide-react'
import { isRouteErrorResponse, useRouteError } from 'react-router-dom'
import { Button } from '@/components/ui'
import { NotFoundPage } from './not-found'

export function RouteError() {
  const error = useRouteError()
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFoundPage />
  const message = error instanceof Error ? error.message : 'Unexpected error'
  const isChunk = /dynamically imported module|Loading chunk/i.test(message)
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
      <div className="flex size-14 items-center justify-center rounded-2xl bg-rose-500/10 text-rose-500">
        <AlertTriangle className="size-6" />
      </div>
      <h1 className="text-lg font-semibold">{isChunk ? 'A new version is available' : 'Something went wrong'}</h1>
      <p className="max-w-md text-sm text-fg-muted">{isChunk ? 'Reload to get the latest version of FreelancePilot.' : message}</p>
      <Button variant="primary" leftIcon={<RotateCw />} onClick={() => window.location.reload()}>
        Reload
      </Button>
    </div>
  )
}
