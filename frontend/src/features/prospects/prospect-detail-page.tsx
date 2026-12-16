import { ArrowLeft, Building2, CalendarPlus, Copy, FileSignature, FileText, FolderKanban, GitMerge, Globe, Mail, MoreHorizontal, Pencil, Phone, Plus, ReceiptText, Sparkles, Trash2 } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Page } from '@/components/page'
import { Stagger, StaggerItem } from '@/components/motion'
import { Avatar, Badge, Button, Card, CardBody, CardHeader, ConfirmDialog, DropdownMenu, EmptyState, Field, Input, Select, Skeleton, Tag, Textarea } from '@/components/ui'
import { useAiEnabled } from '@/features/ai/hooks'
import { useChatStore } from '@/features/copilot/chat-store'
import { FollowUpRow } from '@/features/follow-ups/follow-up-row'
import { ClientInvoicesCard } from '@/features/invoices/client-invoices-card'
import { useKnowledge } from '@/features/knowledge/hooks'
import { DueLabel } from '@/features/tasks/task-badges'
import { useToggleTaskDone } from '@/features/tasks/hooks'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { CHANNEL_LABELS, KIND_META, SOURCE_LABELS } from '@/lib/constants'
import { addDays, formatCurrency, formatRelativeTime, fromLocalInputValue, toLocalInputValue } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { FOLLOW_UP_CHANNELS, type FollowUpChannel, type ProspectDetail, type ProspectStage } from '@/types'
import { CheckCircle } from '@/components/ui'
import { ActivityComposer, ActivityTimeline } from './activity-timeline'
import { AiProspectPanel } from './ai-prospect-panel'
import { useCreateFollowUp, useDeleteProspect, useDuplicateProspects, useMoveProspectStage, useProspect, useUpdateProspect } from './hooks'
import { DuplicatesDialog } from './merge-dialog'
import { CloseDate, ScoreRing, StaleBadge, StagePill } from './prospect-badges'
import { ProposalDialog } from './proposal-dialog'
import { TemplateDialog } from '@/features/templates/template-dialog'
import { ProspectFormDialog } from './prospect-form-dialog'
import { StageStepper } from './stage-stepper'
import { LoadError } from '@/components/load-error'
import { isNotFound } from '@/lib/api'

function ScheduleFollowUp({ prospectId }: { prospectId: string }) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [channel, setChannel] = useState<FollowUpChannel>('email')
  const [due, setDue] = useState(() => {
    const d = addDays(new Date(), 2)
    d.setHours(10, 0, 0, 0)
    return toLocalInputValue(d)
  })
  const create = useCreateFollowUp()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!title.trim() || !due) return
    create.mutate(
      { prospectId, title: title.trim(), channel, dueAt: fromLocalInputValue(due) },
      {
        onSuccess: () => {
          setTitle('')
          setOpen(false)
        },
      },
    )
  }
  if (!open)
    return (
      <Button size="sm" variant="ghost" leftIcon={<CalendarPlus />} onClick={() => setOpen(true)} className="w-full justify-start">
        Schedule follow-up
      </Button>
    )
  return (
    <form onSubmit={submit} className="space-y-2 rounded-xl border border-border bg-surface-2/40 p-3">
      <Field label="What" srOnlyLabel>
        <Input inputSize="sm" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Check in on proposal" data-autofocus autoFocus />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Channel" srOnlyLabel>
          <Select selectSize="sm" value={channel} onChange={(e) => setChannel(e.target.value as FollowUpChannel)} options={FOLLOW_UP_CHANNELS.map((c) => ({ value: c, label: CHANNEL_LABELS[c] }))} />
        </Field>
        <Field label="When" srOnlyLabel>
          <Input inputSize="sm" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" type="submit" loading={create.isPending} disabled={!title.trim()}>
          Schedule
        </Button>
      </div>
    </form>
  )
}

function NotesCard({ p }: { p: ProspectDetail }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(p.notes ?? '')
  const update = useUpdateProspect()
  const save = () => {
    setEditing(false)
    if (value !== (p.notes ?? '')) update.mutate({ id: p.id, patch: { notes: value || null } })
  }
  return (
    <Card>
      <CardHeader
        title="Notes"
        action={
          !editing && (
            <Button size="icon-xs" variant="ghost" aria-label="Edit notes" onClick={() => setEditing(true)}>
              <Pencil />
            </Button>
          )
        }
      />
      <CardBody>
        {editing ? (
          <Textarea
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setValue(p.notes ?? '')
                setEditing(false)
              }
            }}
            autoGrow
            rows={4}
            autoFocus
            aria-label="Prospect notes"
          />
        ) : (
          <button type="button" onClick={() => setEditing(true)} className="w-full rounded-lg text-left text-[13px] leading-relaxed text-fg-muted hover:bg-surface-2/60">
            {p.notes ? <span className="whitespace-pre-wrap">{p.notes}</span> : <span className="text-fg-subtle">Add notes about needs, budget, decision makers…</span>}
          </button>
        )}
      </CardBody>
    </Card>
  )
}

function ContactRow({ icon, children, href }: { icon: React.ReactNode; children: React.ReactNode; href?: string }) {
  const content = (
    <>
      <span className="text-fg-subtle [&_svg]:size-4">{icon}</span>
      <span className="min-w-0 truncate">{children}</span>
    </>
  )
  return href ? (
    <a href={href} target={href.startsWith('http') ? '_blank' : undefined} rel="noreferrer" className="flex items-center gap-2.5 rounded-md py-1 text-[13px] text-fg-muted hover:text-accent">
      {content}
    </a>
  ) : (
    <div className="flex items-center gap-2.5 py-1 text-[13px] text-fg-muted">{content}</div>
  )
}

export default function ProspectDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const prospect = useProspect(id)
  const p = prospect.data
  useDocumentTitle(p?.name ?? 'Prospect')
  const ai = useAiEnabled()
  const currency = useAuthStore((s) => s.user?.currency ?? 'USD')
  const move = useMoveProspectStage()
  const del = useDeleteProspect()
  const celebrate = useUiStore((s) => s.celebrate)
  const openCreate = useUiStore((s) => s.openCreate)
  const openTask = useUiStore((s) => s.openTask)
  const toggle = useToggleTaskDone()
  const docs = useKnowledge(id ? { prospectId: id } : {})
  const [editOpen, setEditOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [proposalOpen, setProposalOpen] = useState(false)
  const [mergeOpen, setMergeOpen] = useState(false)
  const dups = useDuplicateProspects(!!id)
  const dupOf = (dups.data ?? []).find((g) => g.prospects.some((x) => x.id === id))?.prospects.filter((x) => x.id !== id) ?? []

  if (prospect.isLoading)
    return (
      <Page title="Prospect">
        <Skeleton className="mb-4 h-5 w-32" />
        <Skeleton className="mb-6 h-36 w-full rounded-xl" />
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-80 rounded-xl lg:col-span-2" />
          <Skeleton className="h-80 rounded-xl" />
        </div>
      </Page>
    )
  if (!p && prospect.isError && !isNotFound(prospect.error))
    return (
      <Page title="Prospect">
        <LoadError what="this prospect" error={prospect.error} onRetry={() => prospect.refetch()} />
      </Page>
    )
  if (!p || isNotFound(prospect.error))
    return (
      <Page title="Prospect not found">
        <EmptyState
          title="Prospect not found"
          description="It may have been deleted."
          action={
            <Button variant="secondary" leftIcon={<ArrowLeft />} onClick={() => navigate('/prospects')}>
              Back to prospects
            </Button>
          }
        />
      </Page>
    )

  const onStage = (stage: ProspectStage, e: React.MouseEvent) => {
    const x = e.clientX
    const y = e.clientY
    move.move(p, stage, () => celebrate(x, y))
  }

  const askCopilot = () => {
    useUiStore.getState().setCopilot(true)
    void useChatStore.getState().send(`Give me a quick briefing on ${p.name}${p.company ? ` (${p.company})` : ''} and what I should do next.`, {
      page: `/prospects/${p.id}`,
      entityType: 'prospect',
      entityId: p.id,
    })
  }

  const weighted = (p.value * p.probability) / 100

  return (
    <Page title={p.name}>
      <Link to="/prospects" className="mb-4 inline-flex items-center gap-1 text-[13px] text-fg-subtle hover:text-fg">
        <ArrowLeft className="size-3.5" /> Prospects
      </Link>

      <Stagger className="space-y-4">
        <StaggerItem>
          <Card className="relative overflow-hidden">
            <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-accent/10 to-transparent" aria-hidden="true" />
            <CardBody className="relative space-y-5">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <Avatar name={p.name} size="xl" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="truncate text-xl font-semibold tracking-tight sm:text-2xl">{p.name}</h1>
                    <StagePill stage={p.stage} />
                  </div>
                  <p className="mt-0.5 flex items-center gap-1.5 text-sm text-fg-muted">
                    {p.company && (
                      <>
                        <Building2 className="size-3.5" /> {p.company} ·
                      </>
                    )}
                    <span>{SOURCE_LABELS[p.source]}</span>
                    {p.lastContactedAt && <span className="text-fg-subtle">· last contact {formatRelativeTime(p.lastContactedAt)}</span>}
                  </p>
                  <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
                    <div>
                      <dt className="text-[11px] font-medium uppercase tracking-wider text-fg-subtle">Value</dt>
                      <dd className="text-lg font-semibold tabular">{formatCurrency(p.value, currency)}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium uppercase tracking-wider text-fg-subtle">Probability</dt>
                      <dd className="text-lg font-semibold tabular">{p.probability}%</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium uppercase tracking-wider text-fg-subtle">Weighted</dt>
                      <dd className="text-lg font-semibold tabular text-fg-muted">{formatCurrency(weighted, currency)}</dd>
                    </div>
                    {p.stage !== 'won' && p.stage !== 'lost' && (
                      <div>
                        <dt className="text-[11px] font-medium uppercase tracking-wider text-fg-subtle">Expected close</dt>
                        <dd className="pt-1">
                          {p.expectedCloseDate ? (
                            <CloseDate date={p.expectedCloseDate} className="text-[13px]" />
                          ) : (
                            <button type="button" onClick={() => setEditOpen(true)} className="text-[13px] text-accent hover:underline">
                              Set a date
                            </button>
                          )}
                        </dd>
                      </div>
                    )}
                  </dl>
                  <p className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-fg-subtle">
                    <span>
                      {p.daysInStage} day{p.daysInStage === 1 ? '' : 's'} in this stage
                    </span>
                    <StaleBadge stale={p.stale} />
                  </p>
                </div>
                <div className="flex items-center gap-3 sm:flex-col sm:items-end">
                  <ScoreRing score={p.score} size={64} />
                  <div className="flex flex-wrap gap-1 sm:justify-end">
                    {ai && (
                      <Button size="sm" variant="subtle" leftIcon={<Sparkles />} onClick={askCopilot}>
                        Ask Copilot
                      </Button>
                    )}
                    {ai && p.stage !== 'won' && p.stage !== 'lost' && (
                      <Button size="sm" variant="secondary" leftIcon={<FileSignature />} onClick={() => setProposalOpen(true)}>
                        Write proposal
                      </Button>
                    )}
                    <Button size="sm" variant="secondary" leftIcon={<Copy />} onClick={() => setTemplatesOpen(true)}>
                      Templates
                    </Button>
                    <DropdownMenu
                      label="Prospect actions"
                      items={[
                        { label: 'Edit details', icon: <Pencil />, onSelect: () => setEditOpen(true) },
                        { label: 'New task for prospect', icon: <Plus />, onSelect: () => openCreate('task', { prospectId: p.id }) },
                        { label: 'New project', icon: <FolderKanban />, onSelect: () => openCreate('project', { prospectId: p.id }) },
                        { label: 'Add document', icon: <FileText />, onSelect: () => openCreate('doc', { prospectId: p.id }) },
                        { label: 'Create invoice', icon: <ReceiptText />, onSelect: () => openCreate('invoice', { prospectId: p.id }) },
                        ...(dupOf.length ? [{ label: 'Merge duplicate…', icon: <GitMerge />, onSelect: () => setMergeOpen(true) }] : []),
                        { type: 'separator' },
                        { label: 'Delete prospect', icon: <Trash2 />, danger: true, onSelect: () => setConfirmDelete(true) },
                      ]}
                      trigger={(tp) => (
                        <Button {...tp} size="icon-sm" variant="secondary" aria-label="More actions">
                          <MoreHorizontal />
                        </Button>
                      )}
                    />
                  </div>
                </div>
              </div>
              {dupOf.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[13px]" role="status">
                  <span className="flex items-center gap-2 text-amber-800 dark:text-amber-200">
                    <Copy className="size-4" /> Possible duplicate of {dupOf.map((d) => `${d.name}${d.company ? ` (${d.company})` : ''}`).join(', ')}
                  </span>
                  <Button size="xs" variant="secondary" leftIcon={<GitMerge />} onClick={() => setMergeOpen(true)}>
                    Review &amp; merge
                  </Button>
                </div>
              )}
              <StageStepper stage={p.stage} onChange={onStage} disabled={move.isPending} />
              {p.stage === 'lost' && p.lostReason && <p className="text-[13px] text-fg-muted">Lost reason: {p.lostReason}</p>}
            </CardBody>
          </Card>
        </StaggerItem>

        <div className="grid gap-4 lg:grid-cols-3">
          <div className="min-w-0 space-y-4 lg:col-span-2">
            {ai && (
              <StaggerItem>
                <AiProspectPanel prospectId={p.id} />
              </StaggerItem>
            )}
            <StaggerItem>
              <NotesCard p={p} />
            </StaggerItem>
            <StaggerItem>
              <Card>
                <CardHeader title="Activity" description={`${p.activities.length} entries`} />
                <CardBody className="space-y-5">
                  <ActivityComposer prospectId={p.id} />
                  <ActivityTimeline activities={p.activities} />
                </CardBody>
              </Card>
            </StaggerItem>
          </div>

          <div className="min-w-0 space-y-4">
            <StaggerItem>
              <Card>
                <CardHeader title="Contact" />
                <CardBody className="space-y-0.5">
                  {p.email && (
                    <ContactRow icon={<Mail />} href={`mailto:${p.email}`}>
                      {p.email}
                    </ContactRow>
                  )}
                  {p.phone && (
                    <ContactRow icon={<Phone />} href={`tel:${p.phone}`}>
                      {p.phone}
                    </ContactRow>
                  )}
                  {p.website && (
                    <ContactRow icon={<Globe />} href={/^https?:\/\//.test(p.website) ? p.website : `https://${p.website}`}>
                      {p.website.replace(/^https?:\/\//, '')}
                    </ContactRow>
                  )}
                  {!p.email && !p.phone && !p.website && <p className="text-[13px] text-fg-subtle">No contact details yet.</p>}
                  {p.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-3">
                      {p.tags.map((t) => (
                        <Tag key={t}>{t}</Tag>
                      ))}
                    </div>
                  )}
                </CardBody>
              </Card>
            </StaggerItem>

            <StaggerItem>
              <Card>
                <CardHeader title="Follow-ups" description={`${p.followUps.filter((f) => !f.done).length} pending`} />
                <CardBody className="space-y-2 pt-2">
                  <ul>
                    <AnimatePresence initial={false}>
                      {[...p.followUps]
                        .sort((a, b) => Number(a.done) - Number(b.done) || a.dueAt.localeCompare(b.dueAt))
                        .slice(0, 8)
                        .map((f, i) => (
                          <FollowUpRow key={f.id} f={f} showProspect={false} index={i} />
                        ))}
                    </AnimatePresence>
                  </ul>
                  <ScheduleFollowUp prospectId={p.id} />
                </CardBody>
              </Card>
            </StaggerItem>

            <StaggerItem>
              <Card>
                <CardHeader
                  title="Tasks"
                  action={
                    <Button size="icon-xs" variant="ghost" aria-label="Add task" onClick={() => openCreate('task', { prospectId: p.id })}>
                      <Plus />
                    </Button>
                  }
                />
                <CardBody className="pt-2">
                  {p.tasks.length === 0 ? (
                    <p className="text-[13px] text-fg-subtle">No related tasks.</p>
                  ) : (
                    <ul className="space-y-0.5">
                      {p.tasks.map((t) => (
                        <li key={t.id} className="flex items-center gap-2.5 rounded-lg px-1.5 py-1.5 hover:bg-surface-2/70">
                          <CheckCircle size="sm" checked={t.status === 'done'} onChange={() => toggle.toggle(t)} label={`Complete ${t.title}`} />
                          <button type="button" onClick={() => openTask(t.id)} className={cn('min-w-0 flex-1 truncate text-left text-[13px]', t.status === 'done' && 'text-fg-subtle line-through')}>
                            {t.title}
                          </button>
                          <DueLabel date={t.dueDate} done={t.status === 'done'} />
                        </li>
                      ))}
                    </ul>
                  )}
                </CardBody>
              </Card>
            </StaggerItem>

            <StaggerItem className="empty:hidden">
              <ClientInvoicesCard prospectId={p.id} currency={currency} />
            </StaggerItem>

            {p.projects.length > 0 && (
              <StaggerItem>
                <Card>
                  <CardHeader title="Projects" />
                  <CardBody className="space-y-1 pt-2">
                    {p.projects.map((pr) => (
                      <Link key={pr.id} to={`/projects/${pr.id}`} className="flex items-center gap-2 rounded-lg px-1.5 py-1.5 text-[13px] hover:bg-surface-2/70">
                        <span className="size-2.5 rounded-full" style={{ background: pr.color }} />
                        <span className="flex-1 truncate">{pr.name}</span>
                        <span className="text-[11px] tabular text-fg-subtle">
                          {pr.doneTaskCount}/{pr.taskCount}
                        </span>
                      </Link>
                    ))}
                  </CardBody>
                </Card>
              </StaggerItem>
            )}

            <StaggerItem>
              <Card>
                <CardHeader
                  title="Knowledge"
                  description="Docs linked to this prospect"
                  action={
                    <Button size="icon-xs" variant="ghost" aria-label="Add document" onClick={() => openCreate('doc', { prospectId: p.id })}>
                      <Plus />
                    </Button>
                  }
                />
                <CardBody className="space-y-1 pt-2">
                  {(docs.data ?? []).length === 0 ? (
                    <p className="text-[13px] text-fg-subtle">No documents yet. Proposals and meeting notes here make the copilot smarter.</p>
                  ) : (
                    (docs.data ?? []).map((d) => (
                      <Link key={d.id} to={`/knowledge/${d.id}`} className="flex items-center gap-2 rounded-lg px-1.5 py-1.5 text-[13px] hover:bg-surface-2/70">
                        <FileText className="size-4 shrink-0 text-fg-subtle" />
                        <span className="min-w-0 flex-1 truncate">{d.title}</span>
                        <Badge className={KIND_META[d.kind].className}>{KIND_META[d.kind].label}</Badge>
                      </Link>
                    ))
                  )}
                </CardBody>
              </Card>
            </StaggerItem>
          </div>
        </div>
      </Stagger>

      <ProspectFormDialog open={editOpen} onClose={() => setEditOpen(false)} prospect={p} />
      <TemplateDialog open={templatesOpen} onClose={() => setTemplatesOpen(false)} prospect={p} />
      {ai && <ProposalDialog open={proposalOpen} onClose={() => setProposalOpen(false)} prospect={p} />}
      <DuplicatesDialog open={mergeOpen} onClose={() => setMergeOpen(false)} focusId={p.id} />
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete ${p.name}?`}
        description="Their activities and follow-ups will be removed too. This can’t be undone."
        loading={del.isPending}
        onConfirm={() => del.mutate(p.id, { onSuccess: () => navigate('/prospects', { replace: true }) })}
      />
    </Page>
  )
}
