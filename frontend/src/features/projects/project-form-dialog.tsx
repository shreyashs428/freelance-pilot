import { Check } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Button, Dialog, Field, Input, Select, Textarea } from '@/components/ui'
import { useProspects } from '@/features/prospects/hooks'
import { PROJECT_COLORS, PROJECT_STATUS_META } from '@/lib/constants'
import { cn } from '@/lib/utils'
import type { CreateDefaults } from '@/stores/ui'
import { PROJECT_STATUSES, type Project, type ProjectInput, type ProjectStatus } from '@/types'
import { useCreateProject, useUpdateProject } from './hooks'

function initial(p?: Project, d?: CreateDefaults) {
  return {
    name: p?.name ?? '',
    description: p?.description ?? '',
    status: p?.status ?? ('active' as ProjectStatus),
    prospectId: p?.prospectId ?? d?.prospectId ?? '',
    budget: p?.budget != null ? String(p.budget) : '',
    hourlyRate: p?.hourlyRate != null ? String(p.hourlyRate) : '',
    color: p?.color ?? PROJECT_COLORS[Math.floor(Math.random() * PROJECT_COLORS.length)],
    startDate: p?.startDate ?? '',
    dueDate: p?.dueDate ?? '',
  }
}

export function ProjectFormDialog({ open, onClose, project, defaults }: { open: boolean; onClose: () => void; project?: Project; defaults?: CreateDefaults }) {
  const [form, setForm] = useState(() => initial(project, defaults))
  const [error, setError] = useState<string | null>(null)
  const create = useCreateProject()
  const update = useUpdateProject()
  const prospects = useProspects()
  useEffect(() => {
    if (open) {
      setForm(initial(project, defaults))
      setError(null)
    }
  }, [open, project, defaults])
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!form.name.trim()) return setError('Name is required')
    if (form.startDate && form.dueDate && form.dueDate < form.startDate) return setError('Due date must be after the start date')
    const body: ProjectInput = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      status: form.status,
      prospectId: form.prospectId || null,
      budget: form.budget ? Number(form.budget) : null,
      hourlyRate: form.hourlyRate ? Number(form.hourlyRate) : null,
      color: form.color,
      startDate: form.startDate || null,
      dueDate: form.dueDate || null,
    }
    if (project) update.mutate({ id: project.id, patch: body }, { onSuccess: onClose })
    else create.mutate(body, { onSuccess: onClose })
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={project ? 'Edit project' : 'New project'}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="project-form" loading={create.isPending || update.isPending}>
            {project ? 'Save changes' : 'Create project'}
          </Button>
        </>
      }
    >
      <form id="project-form" onSubmit={submit} className="grid gap-4 p-5 sm:grid-cols-2" noValidate>
        <Field label="Name" required error={error} className="sm:col-span-2">
          <Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Website redesign" data-autofocus />
        </Field>
        <Field label="Description" className="sm:col-span-2">
          <Textarea value={form.description} onChange={(e) => set('description', e.target.value)} rows={3} placeholder="Scope, deliverables, links…" />
        </Field>
        <Field label="Status">
          <Select value={form.status} onChange={(e) => set('status', e.target.value as ProjectStatus)} options={PROJECT_STATUSES.map((s) => ({ value: s, label: PROJECT_STATUS_META[s].label }))} />
        </Field>
        <Field label="Client">
          <Select value={form.prospectId} onChange={(e) => set('prospectId', e.target.value)} placeholder="No client" options={(prospects.data ?? []).map((p) => ({ value: p.id, label: p.company ? `${p.name} · ${p.company}` : p.name }))} />
        </Field>
        <Field label="Budget">
          <Input type="number" min={0} step={100} value={form.budget} onChange={(e) => set('budget', e.target.value)} placeholder="5000" />
        </Field>
        <Field label="Hourly rate" hint="Overrides your default rate">
          <Input type="number" min={0} step={5} value={form.hourlyRate} onChange={(e) => set('hourlyRate', e.target.value)} placeholder="Default" />
        </Field>
        <Field label="Start date">
          <Input type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
        </Field>
        <Field label="Due date">
          <Input type="date" value={form.dueDate} onChange={(e) => set('dueDate', e.target.value)} />
        </Field>
        <fieldset className="sm:col-span-2">
          <legend className="mb-1.5 text-[13px] font-medium">Color</legend>
          <div className="flex flex-wrap gap-2">
            {PROJECT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => set('color', c)}
                aria-label={`Color ${c}`}
                aria-pressed={form.color === c}
                className={cn('flex size-7 items-center justify-center rounded-full ring-offset-2 ring-offset-surface transition-transform hover:scale-110', form.color === c && 'ring-2 ring-fg/40')}
                style={{ background: c }}
              >
                {form.color === c && <Check className="size-3.5 text-white" />}
              </button>
            ))}
          </div>
        </fieldset>
      </form>
    </Dialog>
  )
}
