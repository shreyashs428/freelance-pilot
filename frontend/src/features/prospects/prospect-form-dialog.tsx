import { useEffect, useState, type FormEvent } from 'react'
import { Button, Dialog, Field, Input, Select, Textarea } from '@/components/ui'
import { TagInput } from '@/components/tag-input'
import { SOURCE_LABELS, STAGE_META, STAGE_PROBABILITY } from '@/lib/constants'
import type { CreateDefaults } from '@/stores/ui'
import { PROSPECT_SOURCES, PROSPECT_STAGES, type Prospect, type ProspectInput, type ProspectSource, type ProspectStage } from '@/types'
import { useCreateProspect, useUpdateProspect } from './hooks'

type FormState = Required<Pick<ProspectInput, 'name' | 'source' | 'stage' | 'value' | 'tags'>> & {
  company: string
  email: string
  phone: string
  website: string
  notes: string
  probability: string
  expectedCloseDate: string
}

function initial(p?: Prospect, d?: CreateDefaults): FormState {
  return {
    name: p?.name ?? '',
    company: p?.company ?? '',
    email: p?.email ?? '',
    phone: p?.phone ?? '',
    website: p?.website ?? '',
    source: p?.source ?? 'referral',
    stage: p?.stage ?? d?.stage ?? 'lead',
    value: p?.value ?? 0,
    probability: p ? String(p.probability) : '',
    tags: p?.tags ?? [],
    notes: p?.notes ?? '',
    expectedCloseDate: p?.expectedCloseDate ?? '',
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function ProspectFormDialog({ open, onClose, prospect, defaults }: { open: boolean; onClose: () => void; prospect?: Prospect; defaults?: CreateDefaults }) {
  const [form, setForm] = useState(() => initial(prospect, defaults))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const create = useCreateProspect()
  const update = useUpdateProspect()
  const editing = !!prospect

  useEffect(() => {
    if (open) {
      setForm(initial(prospect, defaults))
      setErrors({})
    }
  }, [open, prospect, defaults])

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (!form.name.trim()) errs.name = 'Name is required'
    if (form.email && !EMAIL_RE.test(form.email.trim())) errs.email = 'Enter a valid email'
    if (form.value < 0) errs.value = 'Value can’t be negative'
    // Probability: an untouched field leaves it to the server (a stage change then applies the new stage's
    // default); an emptied field means "use the stage default"; anything typed must be a whole 0–100.
    const touched = !editing || form.probability !== String(prospect.probability)
    const prob = !touched ? undefined : form.probability === '' ? (editing ? STAGE_PROBABILITY[form.stage] : undefined) : Number(form.probability)
    if (prob !== undefined && !(Number.isInteger(prob) && prob >= 0 && prob <= 100)) errs.probability = 'Enter a whole number from 0 to 100'
    setErrors(errs)
    if (Object.keys(errs).length) return
    const body: ProspectInput = {
      name: form.name.trim(),
      company: form.company.trim() || null,
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      website: form.website.trim() || null,
      source: form.source,
      stage: form.stage,
      value: Number(form.value) || 0,
      tags: form.tags,
      notes: form.notes.trim() || null,
      expectedCloseDate: form.expectedCloseDate || null,
      ...(prob !== undefined ? { probability: prob } : {}),
    }
    if (editing) update.mutate({ id: prospect.id, patch: body }, { onSuccess: () => onClose() })
    else create.mutate(body, { onSuccess: () => onClose() })
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editing ? 'Edit prospect' : 'New prospect'}
      description={editing ? undefined : 'Add a lead to your pipeline.'}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="prospect-form" loading={create.isPending || update.isPending}>
            {editing ? 'Save changes' : 'Add prospect'}
          </Button>
        </>
      }
    >
      <form id="prospect-form" onSubmit={submit} className="grid gap-4 p-5 sm:grid-cols-2" noValidate>
        <Field label="Name" required error={errors.name}>
          <Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Jane Cooper" maxLength={200} data-autofocus autoComplete="off" />
        </Field>
        <Field label="Company">
          <Input value={form.company} onChange={(e) => set('company', e.target.value)} placeholder="Acme Inc." maxLength={200} autoComplete="off" />
        </Field>
        <Field label="Email" error={errors.email}>
          <Input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="jane@acme.com" maxLength={254} autoComplete="off" />
        </Field>
        <Field label="Phone">
          <Input type="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="+1 555 000 1234" maxLength={50} autoComplete="off" />
        </Field>
        <Field label="Website" className="sm:col-span-2">
          <Input type="url" value={form.website} onChange={(e) => set('website', e.target.value)} placeholder="https://acme.com" maxLength={500} autoComplete="off" />
        </Field>
        <Field label="Stage">
          <Select value={form.stage} onChange={(e) => set('stage', e.target.value as ProspectStage)} options={PROSPECT_STAGES.map((s) => ({ value: s, label: STAGE_META[s].label }))} />
        </Field>
        <Field label="Source">
          <Select value={form.source} onChange={(e) => set('source', e.target.value as ProspectSource)} options={PROSPECT_SOURCES.map((s) => ({ value: s, label: SOURCE_LABELS[s] }))} />
        </Field>
        <Field label="Deal value" error={errors.value}>
          <Input type="number" min={0} step={100} inputMode="decimal" value={form.value} onChange={(e) => set('value', Number(e.target.value))} />
        </Field>
        <Field label="Probability (%)" hint="Leave empty to use the stage default" error={errors.probability}>
          <Input type="number" min={0} max={100} step={1} inputMode="numeric" value={form.probability} onChange={(e) => set('probability', e.target.value)} placeholder="Auto" />
        </Field>
        <Field label="Expected close date" hint="Feeds the revenue forecast" className="sm:col-span-2">
          <Input type="date" value={form.expectedCloseDate} onChange={(e) => set('expectedCloseDate', e.target.value)} className="sm:max-w-56" />
        </Field>
        <Field label="Tags" className="sm:col-span-2">
          <TagInput value={form.tags} onChange={(t) => set('tags', t)} />
        </Field>
        <Field label="Notes" className="sm:col-span-2">
          <Textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={3} maxLength={20000} placeholder="Context, needs, budget signals…" />
        </Field>
      </form>
    </Dialog>
  )
}
