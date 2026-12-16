import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { pageNameFromTitle } from '@/hooks/use-document-title'

/**
 * Client-side navigation is silent for screen readers. After each path change (not the first
 * render) this announces the new page's title in a polite live region once the page has set it.
 */
export function RouteAnnouncer({ delay = 150 }: { delay?: number }) {
  const { pathname } = useLocation()
  const [message, setMessage] = useState('')
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const t = window.setTimeout(() => setMessage(`${pageNameFromTitle(document.title)} page`), delay)
    return () => window.clearTimeout(t)
  }, [pathname, delay])
  return (
    <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="route-announcer">
      {message}
    </div>
  )
}
