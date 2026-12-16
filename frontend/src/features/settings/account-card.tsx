import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Download, KeyRound, LogOut, ShieldCheck, Trash2 } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Button, Card, CardHeader, Dialog, Field, Input } from '@/components/ui'
import { downloadBlob } from '@/features/import-export/hooks'
import { api, ApiError } from '@/lib/api'
import { toastError } from '@/lib/optimistic'
import { DEMO_EMAIL, passwordStrength } from '@/lib/password'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'

const STRENGTH_COLORS = ['bg-surface-3', 'bg-red-500', 'bg-amber-500', 'bg-sky-500', 'bg-emerald-500']

export function StrengthMeter({ password, context }: { password: string; context: string[] }) {
  const s = passwordStrength(password, context)
  if (!password) return null
  return (
    <div className="space-y-1" aria-live="polite">
      <div className="flex gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={cn('h-1 flex-1 rounded-full transition-colors', i <= s.score ? STRENGTH_COLORS[s.score] : 'bg-surface-3')} />
        ))}
      </div>
      <p className="text-xs text-fg-subtle">
        Strength: <span className="font-medium text-fg-muted">{s.label}</span>
        {s.hints[0] && <> · {s.hints[0]}</>}
      </p>
    </div>
  )
}

type PwForm = { current: string; next: string; confirm: string }
const EMPTY: PwForm = { current: '', next: '', confirm: '' }

/** Password change, sign out everywhere, data export and account deletion. */
export function AccountCard() {
  const user = useAuthStore((s) => s.user)
  const setAuth = useAuthStore((s) => s.setAuth)
  const logout = useAuthStore((s) => s.logout)
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [form, setForm] = useState<PwForm>(EMPTY)
  const [errors, setErrors] = useState<Partial<Record<keyof PwForm, string>>>({})
  const [deleteOpen, setDeleteOpen] = useState(false)
  const isDemo = user?.email === DEMO_EMAIL
  const context = [user?.name ?? '', ...(user?.name ?? '').split(/\s+/), (user?.email ?? '').split('@')[0]]

  const change = useMutation({
    mutationFn: () => api.auth.changePassword({ currentPassword: form.current, newPassword: form.next }),
    onSuccess: (res) => {
      setAuth(res.accessToken, res.user)
      setForm(EMPTY)
      setErrors({})
      toast.success('Password changed', { description: 'Other devices have been signed out.' })
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'WRONG_PASSWORD') setErrors({ current: 'That is not your current password' })
      else toastError(e, 'Could not change password')
    },
  })

  const revoke = useMutation({
    mutationFn: () => api.auth.revokeSessions(),
    onSuccess: (res) => {
      setAuth(res.accessToken, res.user)
      toast.success('Signed out of all other devices')
    },
    onError: (e) => toastError(e, 'Could not sign out other devices'),
  })

  const exportData = useMutation({
    mutationFn: () => api.auth.exportData(),
    onSuccess: (data) => {
      const filename = `freelancepilot-export-${data.exportedAt.slice(0, 10)}.json`
      downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), filename)
      const total = Object.values(data.counts).reduce((a, b) => a + b, 0)
      toast.success('Export ready', { description: `${total} records in ${filename}` })
    },
    onError: (e) => toastError(e, 'Could not export your data'),
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const errs: typeof errors = {}
    if (!form.current) errs.current = 'Enter your current password'
    if (form.next.length < 8) errs.next = 'Use at least 8 characters'
    else if (form.next === form.current) errs.next = 'Choose a different password'
    if (form.confirm !== form.next) errs.confirm = 'Passwords do not match'
    setErrors(errs)
    if (Object.keys(errs).length) return
    change.mutate()
  }

  const set = (k: keyof PwForm) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }))

  return (
    <Card>
      <CardHeader title="Account & security" icon={<ShieldCheck />} description="Password, devices and your data." />
      <div className="space-y-5 px-4 pb-4 sm:px-5 sm:pb-5">
        {isDemo && (
          <p className="rounded-lg bg-surface-2/70 px-3 py-2 text-xs text-fg-muted">
            You are using the demo account, which resets itself. Its password cannot be changed and it cannot be deleted; export still works.
          </p>
        )}
        <form onSubmit={onSubmit} className="space-y-3" noValidate aria-label="Change password">
          <h3 className="flex items-center gap-2 text-[13px] font-semibold">
            <KeyRound className="size-3.5 text-fg-subtle" aria-hidden="true" /> Change password
          </h3>
          {/* Hidden username helps password managers pair the new password with the account. */}
          <input type="text" name="username" autoComplete="username" value={user?.email ?? ''} readOnly hidden />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Current password" error={errors.current}>
              <Input type="password" autoComplete="current-password" value={form.current} onChange={set('current')} disabled={isDemo} />
            </Field>
            <Field label="New password" error={errors.next}>
              <Input type="password" autoComplete="new-password" value={form.next} onChange={set('next')} disabled={isDemo} />
            </Field>
            <Field label="Confirm new password" error={errors.confirm}>
              <Input type="password" autoComplete="new-password" value={form.confirm} onChange={set('confirm')} disabled={isDemo} />
            </Field>
          </div>
          <StrengthMeter password={form.next} context={context} />
          <div className="flex justify-end">
            <Button type="submit" size="sm" loading={change.isPending} disabled={isDemo || !form.current || !form.next}>
              Update password
            </Button>
          </div>
        </form>

        <div className="grid gap-2 border-t border-border pt-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium">Other devices</p>
            <p className="text-xs text-fg-subtle">Signs out every other browser. You stay signed in here.</p>
            <Button size="sm" variant="secondary" leftIcon={<LogOut />} loading={revoke.isPending} onClick={() => revoke.mutate()}>
              Sign out other devices
            </Button>
          </div>
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium">Your data</p>
            <p className="text-xs text-fg-subtle">Everything you have stored, as one JSON file.</p>
            <Button size="sm" variant="secondary" leftIcon={<Download />} loading={exportData.isPending} onClick={() => exportData.mutate()}>
              Export all data
            </Button>
          </div>
        </div>

        <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3">
          <p className="text-[13px] font-medium text-rose-600 dark:text-rose-400">Delete account</p>
          <p className="mt-0.5 text-xs text-fg-subtle">Permanently removes your account, every record and the copilot’s search index. This cannot be undone.</p>
          <Button size="sm" variant="danger" className="mt-2" leftIcon={<Trash2 />} disabled={isDemo} onClick={() => setDeleteOpen(true)}>
            Delete account…
          </Button>
        </div>
      </div>
      <DeleteAccountDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onDeleted={() => {
          setDeleteOpen(false)
          qc.clear()
          logout()
          toast.success('Your account has been deleted')
          navigate('/login', { replace: true })
        }}
      />
    </Card>
  )
}

function DeleteAccountDialog({ open, onClose, onDeleted }: { open: boolean; onClose: () => void; onDeleted: () => void }) {
  const [confirm, setConfirm] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | undefined>()
  const formId = useId()
  const del = useMutation({
    mutationFn: () => api.auth.deleteAccount(password),
    onSuccess: onDeleted,
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'WRONG_PASSWORD') setError('That is not your password')
      else toastError(e, 'Could not delete your account')
    },
  })
  const close = () => {
    setConfirm('')
    setPassword('')
    setError(undefined)
    onClose()
  }
  const ready = confirm.trim() === 'DELETE' && password.length > 0
  return (
    <Dialog
      open={open}
      onClose={close}
      size="sm"
      title="Delete your account?"
      description="All prospects, projects, tasks, time, invoices, documents and copilot history will be erased. Export your data first if you want a copy."
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="danger" type="submit" form={formId} disabled={!ready} loading={del.isPending}>
            Delete forever
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (ready) del.mutate()
        }}
      >
        <Field label="Type DELETE to confirm">
          <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" placeholder="DELETE" />
        </Field>
        <Field label="Password" error={error}>
          <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
      </form>
    </Dialog>
  )
}
