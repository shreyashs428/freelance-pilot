import { useMutation } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { queryClient } from '@/lib/query-client'
import { qk } from '@/lib/query-keys'
import { isSafeRedirect } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import type { AuthResponse } from '@/types'

/** Shared completion for login / register / demo: store the session and go to `?next=` (if safe). */
export function useCompleteAuth() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const setAuth = useAuthStore((s) => s.setAuth)
  return (res: AuthResponse, welcome?: string) => {
    queryClient.clear()
    setAuth(res.accessToken, res.user)
    queryClient.setQueryData(qk.me, res.user)
    if (welcome) toast.success(welcome)
    const next = params.get('next')
    navigate(isSafeRedirect(next) ? next : '/', { replace: true })
  }
}

export function useDemoLogin() {
  const complete = useCompleteAuth()
  return useMutation({
    mutationFn: () => api.auth.demo(),
    onSuccess: (res) => complete(res, 'Welcome to the demo workspace'),
  })
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
