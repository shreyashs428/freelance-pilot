import { useEffect, useState, type FormEvent } from 'react'
import { Button, Dialog, Field, Input, Select, Textarea } from '@/components/ui'
import { TagInput } from '@/components/tag-input'
import { useProjects } from '@/features/projects/hooks'
import { useProspects } from '@/features/prospects/hooks'
import { PRIORITY_META, STATUS_META } from '@/lib/constants'
import type { CreateDefaults } from '@/stores/ui'
import { TASK_PRIORITIES, TASK_STATUSES, type RecurrenceInput, type TaskInput, type TaskPriority, type TaskStatus } from '@/types'
import { parseEstimate } from './estimate'
import { useCreateTask } from './hooks'
import { RecurrencePicker } from './recurrence-picker'

type FormState = Omit<TaskInput, 'estimateMinutes'> & { estimate: string; tags: string[]; recurrence: RecurrenceInput | null }

const empty = (d?: CreateDefaults): FormState => ({
  title: d?.title ?? '',
  description: '',
  status: d?.status ?? 'todo',
  priority: 'medium',
  dueDate: d?.dueDate ?? null,
  estimate: '',
  projectId: d?.projectId ?? null,
  prospectId: d?.prospectId ?? null,
  tags: [],
  recurrence: null,
})

export function TaskFormDialog({ open, onClose, defaults }: { open: boolean; onClose: () => void; defaults?: CreateDefaults }) {
  const [form, setForm] = useState(() => empty(defaults))
  const [errors, setErrors] = useState<{ title?: string; estimate?: string }>({})
  const create = useCreateTask()
  const projects = useProjects()
  const prospects = useProspects()

  useEffect(() => {
    if (open) {
      setForm(empty(defaults))
      setErrors({})
    }
  }, [open, defaults])

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const errs: typeof errors = {}
    if (!form.title.trim()) errs.title = 'Give the task a title'
    const estimate = parseEstimate(form.estimate)
    if (!estimate.ok) errs.estimate = estimate.error
    setErrors(errs)
    if (!estimate.ok || errs.title) return
    create.mutate(
      {
        title: form.title.trim(),
        description: form.description?.trim() || null,
        status: form.status,
        priority: form.priority,
        dueDate: form.dueDate,
        estimateMinutes: estimate.value,
        projectId: form.projectId,
        prospectId: form.prospectId,
        tags: form.tags,
        recurrence: form.recurrence,
      },
      { onSuccess: () => onClose() },
    )
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New task"
      description="Capture it now, organise it later."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="task-form" loading={create.isPending}>
            Create task
          </Button>
        </>
      }
    >
      <form id="task-form" onSubmit={submit} className="grid gap-4 p-5 sm:grid-cols-2" noValidate>
        <Field label="Title" required error={errors.title} className="sm:col-span-2">
          <Input value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={300} placeholder="e.g. Send revised proposal to Acme" data-autofocus />
        </Field>
        <Field label="Description" className="sm:col-span-2">
          <Textarea value={form.description ?? ''} onChange={(e) => set('description', e.target.value)} maxLength={20000} placeholder="Details, links, acceptance criteria…" rows={3} />
        </Field>
        <Field label="Status">
          <Select value={form.status} onChange={(e) => set('status', e.target.value as TaskStatus)} options={TASK_STATUSES.map((s) => ({ value: s, label: STATUS_META[s].label }))} />
        </Field>
        <Field label="Priority">
          <Select value={form.priority} onChange={(e) => set('priority', e.target.value as TaskPriority)} options={TASK_PRIORITIES.map((p) => ({ value: p, label: PRIORITY_META[p].label }))} />
        </Field>
        <Field label="Due date">
          <Input type="date" value={form.dueDate ?? ''} onChange={(e) => set('dueDate', e.target.value || null)} />
        </Field>
        <Field label="Estimate (minutes)" error={errors.estimate}>
          <Input type="number" min={0} max={100000} step={15} inputMode="numeric" value={form.estimate} onChange={(e) => set('estimate', e.target.value)} placeholder="60" />
        </Field>
        <Field label="Project">
          <Select value={form.projectId ?? ''} onChange={(e) => set('projectId', e.target.value || null)} placeholder="No project" options={(projects.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />
        </Field>
        <Field label="Prospect">
          <Select value={form.prospectId ?? ''} onChange={(e) => set('prospectId', e.target.value || null)} placeholder="No prospect" options={(prospects.data ?? []).map((p) => ({ value: p.id, label: p.company ? `${p.name} · ${p.company}` : p.name }))} />
        </Field>
        <Field label="Repeat" className="sm:col-span-2" hint="Completing a repeating task schedules the next one.">
          <RecurrencePicker value={form.recurrence} dueDate={form.dueDate ?? null} onChange={(r) => set('recurrence', r)} />
        </Field>
        <Field label="Tags" className="sm:col-span-2">
          <TagInput value={form.tags} onChange={(t) => set('tags', t)} />
        </Field>
      </form>
    </Dialog>
  )
}
