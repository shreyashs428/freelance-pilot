import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Bot, CheckCircle2, Monitor, Moon, Palette, Sun, User as UserIcon, XCircle } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Page, PageHeader } from '@/components/page'
import { Avatar, Badge, Button, Card, CardHeader, Field, Input, Select, Skeleton } from '@/components/ui'
import { useAiStatus } from '@/features/ai/hooks'
import { api } from '@/lib/api'
import { CURRENCIES } from '@/lib/constants'
import { formatCurrency } from '@/lib/format'
import { toastError } from '@/lib/optimistic'
import { qk } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useThemeStore, type ThemePreference } from '@/stores/theme'
import type { User } from '@/types'
import { toast } from 'sonner'

const FALLBACK_TIMEZONES = ['UTC', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Asia/Karachi', 'Asia/Kolkata', 'Asia/Tokyo', 'Australia/Sydney']

export function listTimezones(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] }
  try {
    const zones = intl.supportedValuesOf?.('timeZone')
    if (zones?.length) return zones.includes('UTC') ? zones : ['UTC', ...zones]
  } catch {
    /* older engines */
  }
  return FALLBACK_TIMEZONES
}

type ProfileForm = { name: string; hourlyRate: string; currency: string; timezone: string }
const toForm = (u: User | null): ProfileForm => ({
  name: u?.name ?? '',
  hourlyRate: u ? String(u.hourlyRate) : '',
  currency: u?.currency ?? 'USD',
  timezone: u?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
})

function ProfileCard() {
  const user = useAuthStore((s) => s.user)
  const setUser = useAuthStore((s) => s.setUser)
  const qc = useQueryClient()
  const [form, setForm] = useState(() => toForm(user))
  const [errors, setErrors] = useState<Partial<Record<keyof ProfileForm, string>>>({})
  const timezones = useMemo(() => listTimezones(), [])
  const currencies = useMemo(() => (user && !CURRENCIES.includes(user.currency) ? [user.currency, ...CURRENCIES] : CURRENCIES), [user])

  // Sync when the user record arrives/changes from the server.
  useEffect(() => setForm(toForm(user)), [user])

  const save = useMutation({
    mutationFn: (body: Partial<Pick<User, 'name' | 'hourlyRate' | 'currency' | 'timezone'>>) => api.auth.updateMe(body),
    onSuccess: (u) => {
      setUser(u)
      qc.setQueryData(qk.me, u)
      qc.invalidateQueries({ queryKey: qk.dashboard })
      toast.success('Settings saved')
    },
    onError: (e) => toastError(e, 'Could not save settings'),
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const errs: typeof errors = {}
    if (!form.name.trim()) errs.name = 'Name is required'
    const rate = Number(form.hourlyRate)
    if (form.hourlyRate.trim() === '' || !Number.isFinite(rate) || rate < 0) errs.hourlyRate = 'Enter a rate of 0 or more'
    setErrors(errs)
    if (Object.keys(errs).length) return
    save.mutate({ name: form.name.trim(), hourlyRate: rate, currency: form.currency, timezone: form.timezone })
  }

  const dirty = user ? JSON.stringify(toForm(user)) !== JSON.stringify(form) : false
  const set = (k: keyof ProfileForm) => (v: string) => setForm((f) => ({ ...f, [k]: v }))

  if (!user) {
    return (
      <Card className="p-5">
        <Skeleton className="h-40" />
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader title="Profile & billing" icon={<UserIcon />} description="Used for earnings, budgets and how dates are shown." />
      <form onSubmit={onSubmit} className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5" noValidate>
        <div className="flex items-center gap-3 rounded-xl bg-surface-2/60 p-3">
          <Avatar name={form.name || user.email} size="lg" />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{form.name || 'Your name'}</p>
            <p className="truncate text-xs text-fg-subtle">{user.email}</p>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" error={errors.name} required>
            <Input value={form.name} onChange={(e) => set('name')(e.target.value)} autoComplete="name" />
          </Field>
          <Field label="Email" hint="Contact support to change your email.">
            <Input value={user.email} readOnly disabled />
          </Field>
          <Field label="Hourly rate" error={errors.hourlyRate} hint={!errors.hourlyRate && form.hourlyRate ? `${formatCurrency(Number(form.hourlyRate) || 0, form.currency)} / hour` : undefined}>
            <Input type="number" inputMode="decimal" min={0} step="1" value={form.hourlyRate} onChange={(e) => set('hourlyRate')(e.target.value)} />
          </Field>
          <Field label="Currency">
            <Select value={form.currency} onChange={(e) => set('currency')(e.target.value)} options={currencies.map((c) => ({ value: c, label: c }))} />
          </Field>
          <Field label="Timezone" className="sm:col-span-2">
            <Select value={form.timezone} onChange={(e) => set('timezone')(e.target.value)} options={(timezones.includes(form.timezone) ? timezones : [form.timezone, ...timezones]).map((z) => ({ value: z, label: z.replace(/_/g, ' ') }))} />
          </Field>
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={!dirty || save.isPending} onClick={() => setForm(toForm(user))}>
            Reset
          </Button>
          <Button type="submit" loading={save.isPending} disabled={!dirty}>
            Save changes
          </Button>
        </div>
      </form>
    </Card>
  )
}

const THEMES: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'system', label: 'System', icon: Monitor },
]

function AppearanceCard() {
  const theme = useThemeStore((s) => s.theme)
  const setTheme = useThemeStore((s) => s.setTheme)
  return (
    <Card>
      <CardHeader title="Appearance" icon={<Palette />} description="Dark by default. System follows your OS." />
      <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-2 px-4 pb-4 sm:px-5 sm:pb-5">
        {THEMES.map((t) => {
          const active = theme === t.value
          return (
            <button
              key={t.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setTheme(t.value)}
              className={cn(
                'flex flex-col items-center gap-2 rounded-xl border p-3 text-[13px] font-medium transition-colors',
                active ? 'border-accent bg-accent-soft text-fg shadow-glow' : 'border-border text-fg-muted hover:bg-surface-2',
              )}
            >
              <span
                className={cn(
                  'flex h-10 w-full items-center justify-center rounded-lg border border-border',
                  t.value === 'dark' ? 'bg-zinc-900 text-zinc-100' : t.value === 'light' ? 'bg-white text-zinc-900' : 'bg-gradient-to-r from-white to-zinc-900 text-zinc-500',
                )}
              >
                <t.icon className="size-4" />
              </span>
              {t.label}
            </button>
          )
        })}
      </div>
    </Card>
  )
}

function AiStatusCard() {
  const { data, isLoading, refetch, isFetching } = useAiStatus()
  return (
    <Card>
      <CardHeader
        title="AI copilot"
        icon={<Bot />}
        description="Status reported by the server."
        action={
          <Button size="xs" variant="ghost" onClick={() => refetch()} loading={isFetching}>
            Check again
          </Button>
        }
      />
      <div className="space-y-3 px-4 pb-4 sm:px-5 sm:pb-5">
        {isLoading ? (
          <Skeleton className="h-16" />
        ) : data?.enabled ? (
          <>
            <p className="flex items-center gap-2 text-sm">
              <CheckCircle2 className="size-4 text-emerald-500" /> Enabled
              {data.primary && <span className="text-fg-subtle">· primary: {data.primary}</span>}
            </p>
            <ul className="flex flex-wrap gap-1.5" aria-label="Providers">
              {data.providers.map((p) => (
                <li key={p}>
                  <Badge tone={p === data.primary ? 'accent' : 'neutral'}>{p}</Badge>
                </li>
              ))}
            </ul>
            <p className="text-xs text-fg-subtle">Providers are tried in order; if one fails the copilot falls back to the next.</p>
          </>
        ) : (
          <>
            <p className="flex items-center gap-2 text-sm">
              <XCircle className="size-4 text-fg-subtle" /> Disabled
            </p>
            <p className="text-xs text-fg-subtle">
              No AI provider is configured on the server. Everything else works normally; AI features appear automatically once a provider key is added.
            </p>
          </>
        )}
      </div>
    </Card>
  )
}

export default function SettingsPage() {
  return (
    <Page title="Settings">
      <PageHeader title="Settings" description="Your profile, preferences and integrations." />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <ProfileCard />
        <div className="space-y-4">
          <AppearanceCard />
          <AiStatusCard />
        </div>
      </div>
    </Page>
  )
}
