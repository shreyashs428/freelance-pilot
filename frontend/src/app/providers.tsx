import { QueryClientProvider } from '@tanstack/react-query'
import { MotionConfig } from 'motion/react'
import { useEffect, type ReactNode } from 'react'
import { Toaster } from 'sonner'
import { AI_DISABLED_STATUS } from '@/features/ai/hooks'
import { configureApi } from '@/lib/api'
import { endSession, installSessionSync } from '@/lib/session'
import { queryClient } from '@/lib/query-client'
import { qk } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth'
import { applyTheme, resolveTheme, useThemeStore } from '@/stores/theme'
import { router } from './router-instance'

let configured = false

function configureOnce() {
  if (configured) return
  configured = true
  installSessionSync()
  configureApi({
    onUnauthorized: () => {
      if (!useAuthStore.getState().token) return
      endSession()
      const { pathname, search } = window.location
      const next = pathname.startsWith('/login') || pathname.startsWith('/register') ? '' : `?next=${encodeURIComponent(pathname + search)}`
      void router.navigate(`/login${next}`, { replace: true })
    },
    onAiDisabled: () => {
      queryClient.setQueryData(qk.aiStatus, AI_DISABLED_STATUS)
      void queryClient.invalidateQueries({ queryKey: qk.aiStatus, refetchType: 'none' })
      // Re-check shortly in case AI comes back.
      setTimeout(() => void queryClient.refetchQueries({ queryKey: qk.aiStatus }), 30_000)
    },
  })
}

function ThemeSync() {
  const theme = useThemeStore((s) => s.theme)
  useEffect(() => {
    applyTheme(theme)
    if (theme !== 'system') return
    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyTheme('system')
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [theme])
  return null
}

export function Providers({ children }: { children: ReactNode }) {
  configureOnce()
  const theme = useThemeStore((s) => s.theme)
  return (
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <ThemeSync />
        {children}
        <Toaster
          theme={resolveTheme(theme)}
          position="bottom-right"
          closeButton
          richColors
          offset={{ bottom: 88, right: 16 }}
          mobileOffset={{ bottom: 88 }}
          toastOptions={{ classNames: { toast: 'font-sans !rounded-xl !border-border', description: '!text-fg-muted' } }}
        />
      </MotionConfig>
    </QueryClientProvider>
  )
}
