import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { isSafeRedirect } from '@/lib/utils'
import { useIsAuthenticated } from '@/stores/auth'

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const authed = useIsAuthenticated()
  const location = useLocation()
  if (!authed) {
    const next = location.pathname === '/' ? '' : `?next=${encodeURIComponent(location.pathname + location.search)}`
    return <Navigate to={`/login${next}`} replace />
  }
  return <>{children}</>
}

export function PublicOnlyRoute({ children }: { children: ReactNode }) {
  const authed = useIsAuthenticated()
  const location = useLocation()
  if (authed) {
    // Honour ?next= so signing in returns to the page that required auth.
    const next = new URLSearchParams(location.search).get('next')
    return <Navigate to={isSafeRedirect(next) ? next : '/'} replace />
  }
  return <>{children}</>
}
