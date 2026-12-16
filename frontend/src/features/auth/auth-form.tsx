import { useMutation } from '@tanstack/react-query'
import { Eye, EyeOff, Lock, Mail, Sparkles, User as UserIcon } from 'lucide-react'
import { useState, type ChangeEvent, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Button, Field, Input } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { EMAIL_RE, useCompleteAuth, useDemoLogin } from './use-auth-actions'

type Mode = 'login' | 'register'
type Errors = Partial<Record<'name' | 'email' | 'password', string>>

export function validateAuth(mode: Mode, v: { name: string; email: string; password: string }): Errors {
  const e: Errors = {}
  if (mode === 'register' && !v.name.trim()) e.name = 'Tell us your name'
  if (!v.email.trim()) e.email = 'Email is required'
  else if (!EMAIL_RE.test(v.email.trim())) e.email = 'Enter a valid email address'
  if (!v.password) e.password = 'Password is required'
  else if (mode === 'register' && v.password.length < 8) e.password = 'Use at least 8 characters'
  return e
}

export function AuthForm({ mode }: { mode: Mode }) {
  const [values, setValues] = useState({ name: '', email: '', password: '' })
  const [errors, setErrors] = useState<Errors>({})
  const [showPw, setShowPw] = useState(false)
  const [params] = useSearchParams()
  const complete = useCompleteAuth()
  const demo = useDemoLogin()

  const submit = useMutation({
    mutationFn: () =>
      mode === 'login'
        ? api.auth.login({ email: values.email.trim(), password: values.password })
        : api.auth.register({ name: values.name.trim(), email: values.email.trim(), password: values.password }),
    onSuccess: (res) => complete(res, mode === 'register' ? `Welcome aboard, ${res.user.name.split(' ')[0]}!` : undefined),
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const errs = validateAuth(mode, values)
    setErrors(errs)
    if (Object.keys(errs).length) return
    submit.mutate()
  }

  const set = (k: keyof typeof values) => (e: ChangeEvent<HTMLInputElement>) => {
    setValues((v) => ({ ...v, [k]: e.target.value }))
    if (errors[k]) setErrors((er) => ({ ...er, [k]: undefined }))
  }

  const serverError = submit.isError ? errorMessage(submit.error, 'Something went wrong') : demo.isError ? errorMessage(demo.error, 'Demo unavailable') : null
  const busy = submit.isPending || demo.isPending
  const next = params.get('next')
  const altHref = `${mode === 'login' ? '/register' : '/login'}${next ? `?next=${encodeURIComponent(next)}` : ''}`

  return (
    <div className="space-y-5">
      <Button
        type="button"
        size="lg"
        className="w-full"
        leftIcon={<Sparkles />}
        loading={demo.isPending}
        disabled={busy}
        onClick={() => demo.mutate()}
      >
        Try the demo
      </Button>
      <div className="flex items-center gap-3 text-[11px] font-medium uppercase tracking-wider text-fg-subtle">
        <span className="h-px flex-1 bg-border" /> or {mode === 'login' ? 'sign in with email' : 'create an account'} <span className="h-px flex-1 bg-border" />
      </div>
      <form onSubmit={onSubmit} noValidate className="space-y-4" aria-label={mode === 'login' ? 'Sign in' : 'Create account'}>
        {mode === 'register' && (
          <Field label="Name" error={errors.name}>
            <Input leftIcon={<UserIcon />} autoComplete="name" value={values.name} onChange={set('name')} placeholder="Alex Rivera" data-autofocus />
          </Field>
        )}
        <Field label="Email" error={errors.email}>
          <Input leftIcon={<Mail />} type="email" autoComplete="email" inputMode="email" value={values.email} onChange={set('email')} placeholder="you@studio.com" />
        </Field>
        <Field label="Password" error={errors.password} hint={mode === 'register' ? 'At least 8 characters' : undefined}>
          <Input
            leftIcon={<Lock />}
            type={showPw ? 'text' : 'password'}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            value={values.password}
            onChange={set('password')}
            rightSlot={
              <button type="button" onClick={() => setShowPw((s) => !s)} className="rounded p-1 text-fg-subtle hover:text-fg" aria-label={showPw ? 'Hide password' : 'Show password'} aria-pressed={showPw}>
                {showPw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            }
          />
        </Field>
        {serverError && (
          <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/8 px-3 py-2 text-[13px] text-rose-700 dark:text-rose-300">
            {serverError}
          </p>
        )}
        <Button type="submit" variant="secondary" size="lg" className="w-full" loading={submit.isPending} disabled={busy}>
          {mode === 'login' ? 'Sign in' : 'Create account'}
        </Button>
      </form>
      <p className="text-center text-sm text-fg-muted">
        {mode === 'login' ? 'New to FreelancePilot?' : 'Already have an account?'}{' '}
        <Link to={altHref} className="font-medium text-accent hover:underline">
          {mode === 'login' ? 'Create an account' : 'Sign in'}
        </Link>
      </p>
    </div>
  )
}
