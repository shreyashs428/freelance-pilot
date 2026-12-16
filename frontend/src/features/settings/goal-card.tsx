import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ListChecks, Target } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { Button, Card, CardHeader, Field, Input, Skeleton, Switch } from '@/components/ui'
import { useOnboarding, useSetOnboardingDismissed } from '@/features/dashboard/onboarding-hooks'
import { api } from '@/lib/api'
import { formatCurrency } from '@/lib/format'
import { toastError } from '@/lib/optimistic'
import { qk } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth'
import { parseGoal } from './goal'

export function GoalCard() {
  const user = useAuthStore((s) => s.user)
  const setUser = useAuthStore((s) => s.setUser)
  const qc = useQueryClient()
  const [value, setValue] = useState(() => (user?.monthlyIncomeGoal ? String(user.monthlyIncomeGoal) : ''))
  const [error, setError] = useState<string>()
  const ref = useRef<HTMLDivElement>(null)
  const location = useLocation()

  // Deep link from the dashboard / checklist: /settings#goal scrolls here and focuses the input.
  useEffect(() => {
    if (location.hash !== '#goal' || !ref.current) return
    ref.current.scrollIntoView?.({ block: 'center' })
    ref.current.querySelector('input')?.focus({ preventScroll: true })
  }, [location.hash])

  const [synced, setSynced] = useState(user?.monthlyIncomeGoal)
  if (user && synced !== user.monthlyIncomeGoal) {
    setSynced(user.monthlyIncomeGoal)
    setValue(user.monthlyIncomeGoal ? String(user.monthlyIncomeGoal) : '')
  }

  const save = useMutation({
    mutationFn: (monthlyIncomeGoal: number | null) => api.auth.updateMe({ monthlyIncomeGoal }),
    onSuccess: (u) => {
      setUser(u)
      qc.setQueryData(qk.me, u)
      qc.invalidateQueries({ queryKey: qk.dashboard })
      toast.success(u.monthlyIncomeGoal ? 'Income goal saved' : 'Income goal removed')
    },
    onError: (e) => toastError(e, 'Could not save the goal'),
  })

  if (!user) return <Skeleton className="h-40 rounded-2xl" />

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const parsed = parseGoal(value)
    if (!parsed.ok) return setError(parsed.error)
    setError(undefined)
    save.mutate(parsed.value)
  }
  const parsed = parseGoal(value)
  const dirty = parsed.ok ? parsed.value !== (user.monthlyIncomeGoal ?? null) : true

  return (
    <div ref={ref} id="goal" className="scroll-mt-24">
      <Card>
        <CardHeader title="Monthly income goal" icon={<Target />} description="Tracked on the dashboard against paid, invoiced and pipeline income." />
        <form onSubmit={onSubmit} className="space-y-3 px-4 pb-4 sm:px-5 sm:pb-5" noValidate>
          <Field label={`Goal per month (${user.currency})`} error={error} hint={parsed.ok && parsed.value ? `${formatCurrency(parsed.value, user.currency)} each month` : 'Leave empty for no goal.'}>
            <Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. 10000" />
          </Field>
          <div className="flex justify-end gap-2">
            {user.monthlyIncomeGoal !== null && (
              <Button type="button" variant="ghost" size="sm" disabled={save.isPending} onClick={() => save.mutate(null)}>
                Remove goal
              </Button>
            )}
            <Button type="submit" size="sm" loading={save.isPending} disabled={!dirty}>
              Save goal
            </Button>
          </div>
        </form>
      </Card>
    </div>
  )
}

export function OnboardingPreferenceCard() {
  const { data, isLoading } = useOnboarding()
  const set = useSetOnboardingDismissed()
  return (
    <Card>
      <CardHeader title="Getting started" icon={<ListChecks />} description="The setup checklist on your dashboard." />
      <div className="flex items-center justify-between gap-3 px-4 pb-4 sm:px-5 sm:pb-5">
        {isLoading || !data ? (
          <Skeleton className="h-5 w-full" />
        ) : (
          <>
            <div className="min-w-0">
              <p className="text-[13px] font-medium">Show checklist</p>
              <p className="text-xs text-fg-subtle">
                {data.completed} of {data.total} steps done{data.allDone ? ' — all set!' : ''}
              </p>
            </div>
            <Switch label="Show getting-started checklist" checked={!data.dismissed} disabled={set.isPending} onChange={(on) => set.mutate(!on)} />
          </>
        )}
      </div>
    </Card>
  )
}
