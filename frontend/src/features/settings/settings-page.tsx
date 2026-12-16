import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Bot, CheckCircle2, Monitor, Moon, Palette, ReceiptText, Sun, User as UserIcon, XCircle } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { Stagger, StaggerItem } from '@/components/motion'
import { Page, PageHeader } from '@/components/page'
import { Avatar, Badge, Button, Card, CardHeader, Field, Input, Select, Skeleton, Textarea } from '@/components/ui'
import { useAiStatus, useRecheckAiStatus } from '@/features/ai/hooks'
import { api } from '@/lib/api'
import { CURRENCIES } from '@/lib/constants'
import { formatCurrency } from '@/lib/format'
import { rebaseForm } from '@/lib/form-sync'
import { toastError } from '@/lib/optimistic'
import { qk } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useThemeStore, type ThemePreference } from '@/stores/theme'
import type { BillingProfile, User } from '@/types'
import { toast } from 'sonner'
import { AccountCard } from './account-card'
import { GoalCard, OnboardingPreferenceCard } from './goal-card'
import { MemoryCard } from './memory-card'
import { UsageCard } from './usage-card'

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

  // Follow the user record when it arrives or changes (another card saved, another tab), keeping unsaved edits.
  const [syncedUser, setSyncedUser] = useState(user)
  if (syncedUser !== user) {
    setSyncedUser(user)
    setForm((f) => rebaseForm(f, toForm(syncedUser), toForm(user)))
  }

  const save = useMutation({
    mutationFn: (body: Partial<Pick<User, 'name' | 'hourlyRate' | 'currency' | 'timezone'>>) => api.auth.updateMe(body),
    onSuccess: (u) => {
      setUser(u)
      setSyncedUser(u)
      setForm(toForm(u))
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
      <CardHeader title="Profile & rates" icon={<UserIcon />} description="Used for earnings, budgets and how dates are shown." />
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
            <Input value={form.name} onChange={(e) => set('name')(e.target.value)} autoComplete="name" maxLength={120} />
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

type BillingForm = { businessName: string; businessAddress: string; taxId: string; paymentInstructions: string; defaultTaxRate: string; paymentTermsDays: string }
const toBillingForm = (u: User | null): BillingForm => ({
  businessName: u?.businessName ?? '',
  businessAddress: u?.businessAddress ?? '',
  taxId: u?.taxId ?? '',
  paymentInstructions: u?.paymentInstructions ?? '',
  defaultTaxRate: String(u?.defaultTaxRate ?? 0),
  paymentTermsDays: String(u?.paymentTermsDays ?? 14),
})

const TERMS = [0, 7, 14, 15, 30, 45, 60, 90]

/** What appears in the "from" block of every invoice, plus defaults for new invoices. */
function BillingCard() {
  const user = useAuthStore((s) => s.user)
  const setUser = useAuthStore((s) => s.setUser)
  const qc = useQueryClient()
  const [form, setForm] = useState(() => toBillingForm(user))
  const [errors, setErrors] = useState<Partial<Record<keyof BillingForm, string>>>({})
  // Follow the user record when it changes (adjusting state during render), keeping unsaved edits.
  const [syncedUser, setSyncedUser] = useState(user)
  if (syncedUser !== user) {
    setSyncedUser(user)
    setForm((f) => rebaseForm(f, toBillingForm(syncedUser), toBillingForm(user)))
  }
  const save = useMutation({
    mutationFn: (body: Partial<BillingProfile>) => api.auth.updateMe(body),
    onSuccess: (u) => {
      setUser(u)
      setSyncedUser(u)
      setForm(toBillingForm(u))
      qc.setQueryData(qk.me, u)
      qc.invalidateQueries({ queryKey: ['invoice'] })
      toast.success('Billing details saved', { description: 'They appear on every invoice.' })
    },
    onError: (e) => toastError(e, 'Could not save billing details'),
  })
  if (!user) return null
  const set = (k: keyof BillingForm) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  const dirty = JSON.stringify(toBillingForm(user)) !== JSON.stringify(form)
  const terms = Number(form.paymentTermsDays)
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const errs: typeof errors = {}
    const tax = Number(form.defaultTaxRate)
    if (form.defaultTaxRate.trim() === '' || !Number.isFinite(tax) || tax < 0 || tax > 100) errs.defaultTaxRate = 'Enter 0–100'
    setErrors(errs)
    if (Object.keys(errs).length) return
    save.mutate({
      businessName: form.businessName.trim() || null,
      businessAddress: form.businessAddress.trim() || null,
      taxId: form.taxId.trim() || null,
      paymentInstructions: form.paymentInstructions.trim() || null,
      defaultTaxRate: tax,
      paymentTermsDays: terms,
    })
  }
  return (
    <Card>
      <CardHeader title="Invoicing" icon={<ReceiptText />} description="Your business details on invoices, and defaults for new ones." />
      <form onSubmit={onSubmit} className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5" noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Business name" hint="Defaults to your name">
            <Input value={form.businessName} onChange={(e) => set('businessName')(e.target.value)} placeholder={user.name} maxLength={200} autoComplete="organization" />
          </Field>
          <Field label="Tax / VAT ID">
            <Input value={form.taxId} onChange={(e) => set('taxId')(e.target.value)} placeholder="Optional" maxLength={100} />
          </Field>
          <Field label="Business address" className="sm:col-span-2">
            <Textarea value={form.businessAddress} onChange={(e) => set('businessAddress')(e.target.value)} rows={3} placeholder={'Street\nCity, postcode\nCountry'} maxLength={1000} />
          </Field>
          <Field label="How clients pay you" className="sm:col-span-2" hint="Bank details, payment link or terms. Printed on every invoice.">
            <Textarea value={form.paymentInstructions} onChange={(e) => set('paymentInstructions')(e.target.value)} rows={3} placeholder="Bank transfer to … · Please quote the invoice number" maxLength={2000} />
          </Field>
          <Field label="Default tax rate" error={errors.defaultTaxRate} hint={!errors.defaultTaxRate ? 'Percent, applied after discounts' : undefined}>
            <Input type="number" inputMode="decimal" min={0} max={100} step="0.1" value={form.defaultTaxRate} onChange={(e) => set('defaultTaxRate')(e.target.value)} />
          </Field>
          <Field label="Payment terms">
            <Select
              value={form.paymentTermsDays}
              onChange={(e) => set('paymentTermsDays')(e.target.value)}
              options={(TERMS.includes(terms) ? TERMS : [...TERMS, terms].sort((a, b) => a - b)).map((d) => ({ value: String(d), label: d === 0 ? 'Due on receipt' : `Net ${d} (${d} days)` }))}
            />
          </Field>
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={!dirty || save.isPending} onClick={() => setForm(toBillingForm(user))}>
            Reset
          </Button>
          <Button type="submit" loading={save.isPending} disabled={!dirty}>
            Save billing details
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
  const { data, isLoading } = useAiStatus()
  const recheck = useRecheckAiStatus()
  return (
    <Card>
      <CardHeader
        title="AI copilot"
        icon={<Bot />}
        description="Status reported by the server."
        action={
          <Button size="xs" variant="ghost" onClick={() => recheck.mutate()} loading={recheck.isPending}>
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
      <Stagger className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <StaggerItem>
            <ProfileCard />
          </StaggerItem>
          <StaggerItem>
            <BillingCard />
          </StaggerItem>
          <StaggerItem>
            <AccountCard />
          </StaggerItem>
          {/* Stored data: memories and past usage are readable and editable with AI off (only model calls need a key). */}
          <StaggerItem>
            <MemoryCard />
          </StaggerItem>
          <StaggerItem>
            <UsageCard />
          </StaggerItem>
        </div>
        <div className="space-y-4">
          <StaggerItem>
            <GoalCard />
          </StaggerItem>
          <StaggerItem>
            <AppearanceCard />
          </StaggerItem>
          <StaggerItem>
            <OnboardingPreferenceCard />
          </StaggerItem>
          <StaggerItem>
            <AiStatusCard />
          </StaggerItem>
        </div>
      </Stagger>
    </Page>
  )
}
