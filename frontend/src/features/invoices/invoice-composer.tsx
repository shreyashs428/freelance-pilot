import { CalendarClock, ChevronDown, Clock, ReceiptText, UserRound } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Dialog, Field, Input, Select, Skeleton, Switch, Textarea } from '@/components/ui'
import { useProjects } from '@/features/projects/hooks'
import { useProspects } from '@/features/prospects/hooks'
import { addDays, formatCurrency, formatDuration, formatShortDate, parseISODate, toISODate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { EMAIL_RE } from '@/features/auth/use-auth-actions'
import { useAuthStore } from '@/stores/auth'
import type { CreateDefaults } from '@/stores/ui'
import type { InvoiceDetail, InvoiceInput, InvoicePatch, Prospect } from '@/types'
import { useCreateInvoice, useUnbilled, useUpdateInvoice } from './hooks'
import { computeTotals, previewTimeLines } from './invoice-math'
import { LineItemsEditor } from './line-items-editor'
import { draftAmount, newLine, type LineDraft } from './lines'

interface FormState {
  prospectId: string
  projectId: string
  clientName: string
  clientCompany: string
  clientEmail: string
  clientAddress: string
  issueDate: string
  dueDate: string
  dueTouched: boolean
  taxRate: string
  discount: string
  notes: string
  lines: LineDraft[]
  includeTime: boolean
  from: string
  to: string
}

const plusDays = (iso: string, n: number) => toISODate(addDays(parseISODate(iso), n))

function initialState(invoice: InvoiceDetail | undefined, defaults: CreateDefaults | undefined, terms: number, taxRate: number): FormState {
  const today = toISODate(new Date())
  if (invoice) {
    return {
      prospectId: invoice.prospectId ?? '',
      projectId: invoice.projectId ?? '',
      clientName: invoice.clientName,
      clientCompany: invoice.clientCompany ?? '',
      clientEmail: invoice.clientEmail ?? '',
      clientAddress: invoice.clientAddress ?? '',
      issueDate: invoice.issueDate,
      dueDate: invoice.dueDate,
      dueTouched: true,
      taxRate: String(invoice.taxRate),
      discount: invoice.discount ? String(invoice.discount) : '',
      notes: invoice.notes ?? '',
      lines: invoice.items.map((it) => newLine({ id: it.id, description: it.description, quantity: String(it.quantity), unitPrice: String(it.unitPrice), source: it.source, minutes: it.minutes })),
      includeTime: false,
      from: '',
      to: '',
    }
  }
  return {
    prospectId: defaults?.prospectId ?? '',
    projectId: defaults?.projectId ?? '',
    clientName: '',
    clientCompany: '',
    clientEmail: '',
    clientAddress: '',
    issueDate: today,
    dueDate: plusDays(today, terms),
    dueTouched: false,
    taxRate: taxRate ? String(taxRate) : '0',
    discount: '',
    notes: '',
    lines: [],
    includeTime: true,
    from: '',
    to: '',
  }
}

const clientFields = (p: Prospect | undefined) => ({ clientName: p?.name ?? '', clientCompany: p?.company ?? '', clientEmail: p?.email ?? '' })

type ComposerProps = { open: boolean; onClose: () => void; defaults?: CreateDefaults; invoice?: InvoiceDetail }

/**
 * Create a draft invoice (from unbilled time and/or fixed lines), or edit a draft's content.
 * Each time the dialog opens it gets a fresh form (a new `key`), while closing keeps the
 * same instance so the exit animation can play.
 */
export function InvoiceComposer(props: ComposerProps) {
  const [session, setSession] = useState(0)
  const [wasOpen, setWasOpen] = useState(props.open)
  if (props.open !== wasOpen) {
    setWasOpen(props.open)
    if (props.open) setSession((n) => n + 1)
  }
  return <ComposerDialog key={session} {...props} />
}

function ComposerDialog({ open, onClose, defaults, invoice }: ComposerProps) {
  const user = useAuthStore((s) => s.user)
  const currency = invoice?.currency ?? user?.currency ?? 'USD'
  const terms = user?.paymentTermsDays ?? 14
  const navigate = useNavigate()
  const prospects = useProspects()
  const projects = useProjects()
  const create = useCreateInvoice()
  const update = useUpdateInvoice()
  const editing = !!invoice
  const [form, setForm] = useState(() => initialState(invoice, defaults, terms, user?.defaultTaxRate ?? 0))
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [showEntries, setShowEntries] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [prefilledFor, setPrefilledFor] = useState('')

  // Fill in the client once the project/prospect lists arrive (state adjusted during render, not in an effect).
  const prospectList = useMemo(() => prospects.data ?? [], [prospects.data])
  if (!editing && form.projectId && !form.prospectId) {
    const linked = projects.data?.find((x) => x.id === form.projectId)?.prospectId
    if (linked) setForm((f) => ({ ...f, prospectId: linked }))
  }
  if (!editing && form.prospectId && prefilledFor !== form.prospectId) {
    const p = prospectList.find((x) => x.id === form.prospectId)
    if (p) {
      setPrefilledFor(p.id)
      setForm((f) => (f.clientName ? f : { ...f, ...clientFields(p) }))
    }
  }

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }))

  const pickProspect = (id: string) => {
    const p = prospectList.find((x) => x.id === id)
    setPrefilledFor(id)
    setForm((f) => ({ ...f, prospectId: id, projectId: f.projectId && projects.data?.find((x) => x.id === f.projectId)?.prospectId !== id ? '' : f.projectId, ...clientFields(p) }))
    setExcluded(new Set())
  }
  const pickProject = (id: string) => {
    const pr = projects.data?.find((x) => x.id === id)
    const p = pr?.prospectId ? prospectList.find((x) => x.id === pr.prospectId) : undefined
    if (p) setPrefilledFor(p.id)
    setForm((f) => ({ ...f, projectId: id, ...(p ? { prospectId: p.id, ...clientFields(p) } : {}) }))
    setExcluded(new Set())
  }
  const setIssue = (v: string) => setForm((f) => ({ ...f, issueDate: v, dueDate: f.dueTouched || !v ? f.dueDate : plusDays(v, terms) }))

  // Unbilled time for the scope (create mode only).
  const scoped = !editing && !!(form.projectId || form.prospectId)
  const unbilledFilters = useMemo(
    () => ({ ...(form.projectId ? { projectId: form.projectId } : { prospectId: form.prospectId }), from: form.from || undefined, to: form.to || undefined, entries: true }),
    [form.projectId, form.prospectId, form.from, form.to],
  )
  const unbilled = useUnbilled(unbilledFilters, open && scoped)
  const entries = useMemo(() => (scoped ? (unbilled.data?.entries ?? []) : []), [scoped, unbilled.data])
  const selected = useMemo(() => (form.includeTime ? entries.filter((e) => !excluded.has(e.id)) : []), [entries, excluded, form.includeTime])
  const timeLines = useMemo(() => previewTimeLines(selected.map((e) => ({ id: e.id, taskId: e.taskId, taskTitle: e.taskTitle, projectId: e.projectId, projectName: e.projectName, minutes: e.minutes, rate: e.rate }))), [selected])

  const totals = computeTotals([...timeLines, ...form.lines.map((l) => ({ amount: draftAmount(l) }))], Number(form.taxRate) || 0, Number(form.discount) || 0)
  const subtotalRaw = totals.subtotal
  const discountTooHigh = (Number(form.discount) || 0) > subtotalRaw
  const discountValue = Number(form.discount)
  const projectOptions = (projects.data ?? []).filter((p) => !form.prospectId || p.prospectId === form.prospectId || p.id === form.projectId)

  const validate = () => {
    const errs: Record<string, string> = {}
    if (!form.clientName.trim()) errs.clientName = 'Who is this invoice for?'
    if (form.clientEmail.trim() && !EMAIL_RE.test(form.clientEmail.trim())) errs.clientEmail = 'Enter a valid email address'
    if (!form.issueDate) errs.issueDate = 'Pick an issue date'
    if (!form.dueDate) errs.dueDate = 'Pick a due date'
    else if (form.issueDate && form.dueDate < form.issueDate) errs.dueDate = 'Due date must be on or after the issue date'
    for (const l of form.lines) {
      if (!l.description.trim()) errs[l.key] = 'Add a description'
      else if (!(Number(l.quantity) >= 0) || l.quantity === '' || !(Number(l.unitPrice) >= 0) || l.unitPrice === '') errs[l.key] = 'Enter a quantity and a unit price of 0 or more'
    }
    const rate = Number(form.taxRate)
    if (form.taxRate !== '' && (!(rate >= 0) || rate > 100)) errs.taxRate = '0–100%'
    if (form.discount.trim() !== '' && !(Number.isFinite(discountValue) && discountValue >= 0)) errs.discount = 'Enter 0 or more'
    else if (discountTooHigh) errs.discount = 'Larger than the subtotal'
    if (!timeLines.length && !form.lines.length) errs.lines = editing ? 'An invoice needs at least one line' : 'Include some unbilled time or add a line item'
    setErrors(errs)
    return Object.keys(errs).length === 0
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!validate()) return
    const common = {
      clientName: form.clientName.trim(),
      clientCompany: form.clientCompany.trim() || null,
      clientEmail: form.clientEmail.trim() || null,
      clientAddress: form.clientAddress.trim() || null,
      issueDate: form.issueDate,
      dueDate: form.dueDate,
      taxRate: Number(form.taxRate) || 0,
      discount: Number(form.discount) || 0,
      notes: form.notes.trim() || null,
    }
    const items = form.lines.map((l) => ({ ...(l.id ? { id: l.id } : {}), description: l.description.trim(), quantity: Number(l.quantity), unitPrice: Number(l.unitPrice) }))
    if (invoice) {
      const patch: InvoicePatch = { ...common, items }
      update.mutate({ id: invoice.id, patch }, { onSuccess: onClose })
      return
    }
    const body: InvoiceInput = {
      ...common,
      prospectId: form.prospectId || null,
      projectId: form.projectId || null,
      items: items.length ? items : undefined,
      timeEntryIds: selected.length ? selected.map((x) => x.id) : undefined,
    }
    create.mutate(body, {
      onSuccess: (inv) => {
        onClose()
        navigate(`/invoices/${inv.id}`)
      },
    })
  }

  const removedTime = invoice ? invoice.items.filter((it) => it.source === 'time' && !form.lines.some((l) => l.id === it.id)) : []

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="xl"
      title={invoice ? `Edit ${invoice.number}` : 'New invoice'}
      description={invoice ? 'Drafts can be edited freely until you mark them as sent.' : 'Bill tracked time and fixed items. It’s saved as a draft you can review before sending.'}
      footer={
        <>
          <div className="mr-auto flex items-baseline gap-2 text-[13px]">
            <span className="text-fg-subtle">Total</span>
            <motion.span key={totals.total} initial={{ opacity: 0.4, y: -2 }} animate={{ opacity: 1, y: 0 }} className="text-base font-semibold tabular">
              {formatCurrency(totals.total, currency, { cents: true })}
            </motion.span>
          </div>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="invoice-composer" loading={create.isPending || update.isPending} leftIcon={<ReceiptText />}>
            {invoice ? 'Save changes' : 'Create draft'}
          </Button>
        </>
      }
    >
      <form id="invoice-composer" onSubmit={submit} noValidate className="space-y-6 p-5">
        <section aria-labelledby="bill-to" className="space-y-3">
          <h3 id="bill-to" className="flex items-center gap-2 text-[13px] font-semibold">
            <UserRound className="size-4 text-fg-subtle" /> Bill to
          </h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {!editing && (
              <>
                <Field label="Client">
                  <Select value={form.prospectId} onChange={(e) => pickProspect(e.target.value)} placeholder="Someone else (type below)" options={prospectList.map((p) => ({ value: p.id, label: p.company ? `${p.company} · ${p.name}` : p.name }))} />
                </Field>
                <Field label="Project" hint={form.projectId ? 'Unbilled time from this project is listed below.' : undefined}>
                  <Select value={form.projectId} onChange={(e) => pickProject(e.target.value)} placeholder="Any of the client’s work" options={projectOptions.map((p) => ({ value: p.id, label: p.name }))} />
                </Field>
              </>
            )}
            <Field label="Name" required error={errors.clientName}>
              <Input value={form.clientName} onChange={(e) => set('clientName', e.target.value)} placeholder="Contact name" maxLength={200} data-autofocus={editing || undefined} />
            </Field>
            <Field label="Company">
              <Input value={form.clientCompany} onChange={(e) => set('clientCompany', e.target.value)} placeholder="Optional" maxLength={200} />
            </Field>
            <Field label="Email" error={errors.clientEmail}>
              <Input type="email" value={form.clientEmail} onChange={(e) => set('clientEmail', e.target.value)} placeholder="billing@client.com" maxLength={254} />
            </Field>
            <Field label="Billing address">
              <Textarea value={form.clientAddress} onChange={(e) => set('clientAddress', e.target.value)} rows={2} placeholder="Street, city, country" maxLength={1000} />
            </Field>
          </div>
        </section>

        {scoped && (
          <section aria-labelledby="unbilled" className="rounded-xl border border-border bg-surface-2/40">
            <div className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="flex size-8 items-center justify-center rounded-lg bg-accent-soft text-accent">
                <Clock className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <h3 id="unbilled" className="text-[13px] font-semibold">
                  Unbilled time
                </h3>
                {unbilled.isLoading ? (
                  <Skeleton className="mt-1 h-3.5 w-48" />
                ) : entries.length ? (
                  <p className="text-xs text-fg-subtle tabular">
                    {form.includeTime ? `${selected.length} of ${entries.length} entries · ${formatDuration(selected.reduce((s, e) => s + e.minutes, 0))}` : `${entries.length} entries not included`}
                  </p>
                ) : (
                  <p className="text-xs text-fg-subtle">Nothing unbilled{form.from || form.to ? ' in this period' : ''}. Add line items below instead.</p>
                )}
              </div>
              {entries.length > 0 && (
                <>
                  <Button size="xs" variant="ghost" rightIcon={<ChevronDown className={cn('transition-transform', showEntries && 'rotate-180')} />} onClick={() => setShowEntries((s) => !s)} aria-expanded={showEntries}>
                    {showEntries ? 'Hide' : 'Review'} entries
                  </Button>
                  <label className="flex items-center gap-2 text-[13px] text-fg-muted">
                    <Switch checked={form.includeTime} onChange={(v) => set('includeTime', v)} label="Include unbilled time" /> Include
                  </label>
                </>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 border-t border-border px-4 py-3 sm:grid-cols-[auto_auto_1fr]">
              <Field label="From" hint="Optional period">
                <Input type="date" inputSize="sm" value={form.from} max={form.to || undefined} onChange={(e) => set('from', e.target.value)} />
              </Field>
              <Field label="To">
                <Input type="date" inputSize="sm" value={form.to} min={form.from || undefined} onChange={(e) => set('to', e.target.value)} />
              </Field>
            </div>
            <AnimatePresence initial={false}>
              {showEntries && entries.length > 0 && (
                <motion.ul
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="max-h-60 divide-y divide-border overflow-y-auto border-t border-border"
                >
                  {entries.map((e) => {
                    const on = form.includeTime && !excluded.has(e.id)
                    return (
                      <li key={e.id}>
                        <label className={cn('flex cursor-pointer items-center gap-3 px-4 py-2 text-[13px] hover:bg-surface-2', !on && 'text-fg-subtle')}>
                          <input
                            type="checkbox"
                            className="size-4 rounded accent-indigo-500"
                            checked={on}
                            disabled={!form.includeTime}
                            onChange={() =>
                              setExcluded((s) => {
                                const next = new Set(s)
                                if (next.has(e.id)) next.delete(e.id)
                                else next.add(e.id)
                                return next
                              })
                            }
                          />
                          <span className="w-16 shrink-0 text-xs tabular text-fg-subtle">{formatShortDate(e.startedAt)}</span>
                          <span className="min-w-0 flex-1 truncate">
                            {e.taskTitle ?? e.description ?? 'Untitled'}
                            {e.projectName && <span className="text-fg-subtle"> · {e.projectName}</span>}
                          </span>
                          <span className="w-14 text-right tabular">{formatDuration(e.minutes)}</span>
                          <span className="hidden w-20 text-right tabular text-fg-muted sm:inline">{formatCurrency(e.amount, currency, { cents: true })}</span>
                        </label>
                      </li>
                    )
                  })}
                </motion.ul>
              )}
            </AnimatePresence>
            {form.includeTime && timeLines.length > 0 && (
              <ul className="space-y-1 border-t border-border px-4 py-3">
                {timeLines.map((l) => (
                  <motion.li key={l.key} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-3 text-[13px]">
                    <span className="min-w-0 flex-1 truncate">{l.description}</span>
                    <span className="text-xs tabular text-fg-subtle">
                      {l.quantity} h × {formatCurrency(l.unitPrice, currency, { cents: true })}
                    </span>
                    <span className="w-24 text-right font-semibold tabular">{formatCurrency(l.amount, currency, { cents: true })}</span>
                  </motion.li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section aria-labelledby="lines" className="space-y-2">
          <h3 id="lines" className="flex items-center gap-2 text-[13px] font-semibold">
            <ReceiptText className="size-4 text-fg-subtle" /> {scoped ? 'Additional line items' : 'Line items'}
          </h3>
          <LineItemsEditor lines={form.lines} onChange={(lines) => set('lines', lines)} currency={currency} errors={errors} />
          {errors.lines && (
            <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
              {errors.lines}
            </p>
          )}
          {removedTime.length > 0 && (
            <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
              Removing {removedTime.length === 1 ? 'a tracked-time line' : `${removedTime.length} tracked-time lines`} puts {formatDuration(removedTime.reduce((s, it) => s + (it.minutes ?? 0), 0))} back into unbilled time.
            </p>
          )}
        </section>

        <section className="grid gap-5 md:grid-cols-[1fr_280px]">
          <div className="grid content-start gap-3 sm:grid-cols-2">
            <Field label="Issue date" error={errors.issueDate}>
              <Input type="date" value={form.issueDate} onChange={(e) => setIssue(e.target.value)} />
            </Field>
            <Field label="Due date" error={errors.dueDate} hint={!errors.dueDate && form.issueDate && form.dueDate ? `Net ${Math.max(0, Math.round((parseISODate(form.dueDate).getTime() - parseISODate(form.issueDate).getTime()) / 86_400_000))}` : undefined}>
              <Input type="date" value={form.dueDate} min={form.issueDate || undefined} onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value, dueTouched: true }))} />
            </Field>
            <Field label="Notes" className="sm:col-span-2" hint="Shown on the invoice, e.g. a thank-you or project reference.">
              <Textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} maxLength={4000} placeholder="Thank you for your business!" />
            </Field>
          </div>
          <div className="space-y-3 rounded-xl border border-border bg-surface-2/40 p-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Tax %" error={errors.taxRate}>
                <Input type="number" inputSize="sm" min={0} max={100} step="0.1" value={form.taxRate} onChange={(e) => set('taxRate', e.target.value)} className="text-right tabular" />
              </Field>
              <Field label="Discount" error={errors.discount}>
                <Input type="number" inputSize="sm" min={0} step="0.01" value={form.discount} onChange={(e) => set('discount', e.target.value)} placeholder="0.00" className="text-right tabular" />
              </Field>
            </div>
            <dl className="space-y-1.5 border-t border-border pt-3 text-[13px]">
              <div className="flex justify-between text-fg-muted">
                <dt>Subtotal</dt>
                <dd className="tabular">{formatCurrency(totals.subtotal, currency, { cents: true })}</dd>
              </div>
              {totals.discount > 0 && (
                <div className="flex justify-between text-fg-muted">
                  <dt>Discount</dt>
                  <dd className="tabular">−{formatCurrency(totals.discount, currency, { cents: true })}</dd>
                </div>
              )}
              <div className="flex justify-between text-fg-muted">
                <dt>Tax ({Number(form.taxRate) || 0}%)</dt>
                <dd className="tabular">{formatCurrency(totals.taxAmount, currency, { cents: true })}</dd>
              </div>
              <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
                <dt>Total</dt>
                <dd className="tabular">{formatCurrency(totals.total, currency, { cents: true })}</dd>
              </div>
            </dl>
            <p className="flex items-center gap-1.5 text-[11px] text-fg-subtle">
              <CalendarClock className="size-3.5" /> Due {form.dueDate ? formatShortDate(form.dueDate) : '—'}
            </p>
          </div>
        </section>
      </form>
    </Dialog>
  )
}
