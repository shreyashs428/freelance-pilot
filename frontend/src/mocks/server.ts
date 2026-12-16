// Dev-only in-browser mock of the FreelancePilot API (VITE_MOCK=true).
// Loaded through a dynamic import in lib/api.ts, so it never ships in production bundles.
import type {
  Activity,
  AgentEvent,
  AppNotification,
  CalendarItem,
  DashboardData,
  FollowUp,
  Invoice,
  InvoiceDetail,
  InvoiceItem,
  InvoiceStatus,
  InvoiceSummary,
  KnowledgeDoc,
  KnowledgeDocSummary,
  Memory,
  NextAction,
  NotificationFeed,
  PlanStep,
  Project,
  Prospect,
  ProspectStage,
  PipelineAnalytics,
  StaleInfo,
  ImportPreview,
  ImportRowPreview,
  RecurrenceInput,
  RetrievedChunk,
  RunStats,
  SavedView,
  SourceItem,
  Task,
  TimeEntry,
  UnbilledGroup,
  UnbilledView,
  IncomeGoal,
  Onboarding,
  OnboardingStep,
  Timesheet,
  TimesheetBillable,
  TimesheetLine,
} from '@/types'
import { PROSPECT_STAGES, TASK_PRIORITIES, TASK_STATUSES } from '@/types'
import { computeTotals, daysBetween, hoursFromMinutes, lineAmount, nextInvoiceNumber, viewStatus } from '@/features/invoices/invoice-math'
import { DEMO_EMAIL } from '@/lib/password'
import { STAGE_PROBABILITY } from '@/lib/constants'
import { describeRecurrence, nextOccurrence, normalizeRecurrence, pinRecurrence } from '@/lib/recurrence'
import { DEMO_BILLING, iso, isoDate, seed, type DocRow, type InvoiceRow, type MockDb, type ProspectRow, type TaskRow } from './fixtures'

const STORAGE_KEY = 'fp-mock-db'
const TOKEN = 'mock-token'
const DAY = 86_400_000
const AI_ENABLED = (() => {
  try {
    return localStorage.getItem('fp-mock-ai') !== 'off'
  } catch {
    return true
  }
})()

let db: MockDb = load()

function load(): MockDb {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return migrate(JSON.parse(raw) as MockDb)
  } catch {
    /* ignore */
  }
  return seed()
}
/** Bring a db saved by an older build up to the current shape. */
function migrate(d: MockDb): MockDb {
  d.invoices ??= []
  d.memories ??= []
  d.user = { ...DEMO_BILLING, ...d.user }
  for (const e of d.time) e.invoiceId ??= null
  d.views ??= []
  d.readNotifications ??= []
  if (d.user.monthlyIncomeGoal === undefined) d.user.monthlyIncomeGoal = DEMO_BILLING.monthlyIncomeGoal
  return d
}
function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db))
  } catch {
    /* ignore quota */
  }
}

let seq = Date.now()
const newId = (prefix: string) => `${prefix}_${(seq++).toString(36)}`
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ── Derived views ────────────────────────────────────────────────────────────
const minutesOf = (e: { startedAt: string; endedAt: string | null }) =>
  Math.max(0, Math.round(((e.endedAt ? new Date(e.endedAt).getTime() : Date.now()) - new Date(e.startedAt).getTime()) / 60_000))

function viewTask(row: TaskRow): Task {
  const { nextOccurrenceId, ...t } = row
  const subs = db.tasks.filter((s) => s.parentId === t.id)
  const next = nextOccurrenceId ? db.tasks.find((x) => x.id === nextOccurrenceId) : undefined
  return {
    ...t,
    recurrence: t.recurrence ?? null,
    recurrenceLabel: t.recurrence ? describeRecurrence(t.recurrence) : null,
    nextOccurrence: next ? { id: next.id, dueDate: next.dueDate } : null,
    projectName: db.projects.find((p) => p.id === t.projectId)?.name ?? null,
    prospectName: db.prospects.find((p) => p.id === t.prospectId)?.name ?? null,
    subtaskCount: subs.length,
    subtaskDoneCount: subs.filter((s) => s.status === 'done').length,
    trackedMinutes: db.time.filter((e) => e.taskId === t.id).reduce((n, e) => n + minutesOf(e), 0),
  }
}

// Mirrors backend/src/prospects/stale.ts (thresholds in days).
const NO_CONTACT_DAYS: Partial<Record<ProspectStage, number>> = { lead: 14, contacted: 10, qualified: 14, proposal: 10, negotiation: 7 }
const STUCK_DAYS: Partial<Record<ProspectStage, number>> = { lead: 45, contacted: 30, qualified: 30, proposal: 30, negotiation: 30 }

function staleOf(p: ProspectRow, daysInStage: number, nextFollowUpAt: string | null): StaleInfo | null {
  if (p.stage === 'won' || p.stage === 'lost') return null
  if (p.expectedCloseDate && p.expectedCloseDate < today()) {
    const days = Math.round((Date.parse(today()) - Date.parse(p.expectedCloseDate)) / DAY)
    return { reason: 'close_date_passed', days, label: `Close date passed ${days} day${days === 1 ? '' : 's'} ago` }
  }
  const since = Math.floor((Date.now() - Date.parse(p.lastContactedAt ?? p.createdAt)) / DAY)
  const upcoming = nextFollowUpAt && nextFollowUpAt > iso()
  if (!upcoming && since >= (NO_CONTACT_DAYS[p.stage] ?? 14)) return { reason: 'no_contact', days: since, label: p.lastContactedAt ? `No contact for ${since} days` : `Not contacted in ${since} days` }
  if (daysInStage >= (STUCK_DAYS[p.stage] ?? 30)) return { reason: 'stuck_in_stage', days: daysInStage, label: `${daysInStage} days in ${p.stage}` }
  return null
}

function viewProspect(p: ProspectRow): Prospect {
  const next = db.followUps.filter((f) => f.prospectId === p.id && !f.done).sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0]
  const daysSince = p.lastContactedAt ? (Date.now() - new Date(p.lastContactedAt).getTime()) / DAY : 30
  const score = p.stage === 'won' ? 100 : p.stage === 'lost' ? 0 : Math.round(Math.max(5, Math.min(98, p.probability * 0.6 + Math.min(30, p.value / 800) + Math.max(0, 20 - daysSince))))
  const stageChangedAt = p.stageChangedAt ?? p.createdAt
  const daysInStage = Math.max(0, Math.floor((Date.now() - Date.parse(stageChangedAt)) / DAY))
  return {
    ...p,
    expectedCloseDate: p.expectedCloseDate ?? null,
    stageChangedAt,
    daysInStage,
    stale: staleOf(p, daysInStage, next?.dueAt ?? null),
    score,
    nextFollowUpAt: next?.dueAt ?? null,
    openTaskCount: db.tasks.filter((t) => t.prospectId === p.id && t.status !== 'done' && !t.parentId).length,
  }
}

function viewProject(p: MockDb['projects'][number]): Project {
  const tasks = db.tasks.filter((t) => t.projectId === p.id && !t.parentId)
  return {
    ...p,
    prospectName: db.prospects.find((x) => x.id === p.prospectId)?.name ?? null,
    taskCount: tasks.length,
    doneTaskCount: tasks.filter((t) => t.status === 'done').length,
    trackedMinutes: db.time.filter((e) => e.projectId === p.id).reduce((n, e) => n + minutesOf(e), 0),
    billableMinutes: db.time.filter((e) => e.projectId === p.id && e.billable).reduce((n, e) => n + minutesOf(e), 0),
  }
}

const viewFollowUp = (f: MockDb['followUps'][number]): FollowUp => ({ ...f, prospectName: db.prospects.find((p) => p.id === f.prospectId)?.name ?? 'Unknown' })

const viewTime = (e: MockDb['time'][number]): TimeEntry => ({
  ...e,
  invoiceId: e.invoiceId ?? null,
  invoiceNumber: e.invoiceId ? (db.invoices.find((i) => i.id === e.invoiceId)?.number ?? null) : null,
  minutes: minutesOf(e),
  taskTitle: db.tasks.find((t) => t.id === e.taskId)?.title ?? null,
  projectName: db.projects.find((p) => p.id === e.projectId)?.name ?? null,
})

function viewDoc(d: DocRow): KnowledgeDoc {
  return {
    ...d,
    prospectName: db.prospects.find((p) => p.id === d.prospectId)?.name ?? null,
    projectName: db.projects.find((p) => p.id === d.projectId)?.name ?? null,
    wordCount: d.content.split(/\s+/).filter(Boolean).length,
  }
}
function viewDocSummary(d: DocRow): KnowledgeDocSummary {
  const { content, ...rest } = viewDoc(d)
  return { ...rest, excerpt: content.slice(0, 240) }
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function json(data: unknown, status = 200) {
  return new Response(status === 204 ? null : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
function error(status: number, message: string, code?: string) {
  return json({ statusCode: status, message, error: code ?? 'Error' }, status)
}
const ok = () => json({ ok: true })
const today = () => isoDate(0)
const startOfWeek = () => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d
}
const matchesQ = (q: string | null, ...fields: (string | null | undefined)[]) => !q || fields.some((f) => f?.toLowerCase().includes(q.toLowerCase()))

function stopRunning() {
  const running = db.time.find((e) => !e.endedAt)
  if (running) running.endedAt = iso()
  return running
}

function logActivity(prospectId: string, type: Activity['type'], content: string) {
  const a: Activity = { id: newId('a'), prospectId, type, content, occurredAt: iso(), createdAt: iso() }
  db.activities.unshift(a)
  return a
}

function changeStage(p: ProspectRow, stage: ProspectStage, probability?: number) {
  if (p.stage === stage) return
  logActivity(p.id, 'stage_change', `Stage changed from ${p.stage} to ${stage}`)
  p.stage = stage
  p.stageChangedAt = iso()
  p.probability = probability ?? STAGE_PROBABILITY[stage]
}

function dashboard(): DashboardData {
  const t0 = today()
  const top = db.tasks.filter((t) => !t.parentId)
  const open = top.filter((t) => t.status !== 'done')
  const active = db.prospects.filter((p) => p.stage !== 'won' && p.stage !== 'lost')
  const won = db.prospects.filter((p) => p.stage === 'won')
  const lost = db.prospects.filter((p) => p.stage === 'lost')
  const sow = startOfWeek().getTime()
  const weekEntries = db.time.filter((e) => new Date(e.startedAt).getTime() >= sow)
  const minutesThisWeek = weekEntries.reduce((n, e) => n + minutesOf(e), 0)
  const billable = weekEntries.filter((e) => e.billable)
  const now = new Date()
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })
  const base = [8200, 11400, 6900, 14800, 12100]
  const pendingFu = db.followUps.filter((f) => !f.done)
  return {
    tasks: {
      total: top.length,
      open: open.length,
      dueToday: open.filter((t) => t.dueDate === t0).length,
      overdue: open.filter((t) => t.dueDate && t.dueDate < t0).length,
      completedThisWeek: top.filter((t) => t.completedAt && new Date(t.completedAt).getTime() >= sow).length,
    },
    prospects: {
      total: db.prospects.length,
      active: active.length,
      won: won.length,
      lost: lost.length,
      pipelineValue: active.reduce((n, p) => n + p.value, 0),
      weightedValue: Math.round(active.reduce((n, p) => n + (p.value * p.probability) / 100, 0)),
      winRate: won.length + lost.length ? Math.round((won.length / (won.length + lost.length)) * 100) : null,
      byStage: PROSPECT_STAGES.filter((s) => s !== 'lost').map((stage) => {
        const ps = db.prospects.filter((p) => p.stage === stage)
        return { stage, count: ps.length, value: ps.reduce((n, p) => n + p.value, 0) }
      }),
    },
    followUps: {
      dueToday: pendingFu.filter((f) => f.dueAt.slice(0, 10) === new Date().toISOString().slice(0, 10)).length,
      overdue: pendingFu.filter((f) => new Date(f.dueAt).getTime() < Date.now()).length,
      upcoming: pendingFu.sort((a, b) => a.dueAt.localeCompare(b.dueAt)).slice(0, 5).map(viewFollowUp),
    },
    time: {
      minutesThisWeek,
      billableMinutesThisWeek: billable.reduce((n, e) => n + minutesOf(e), 0),
      earningsThisWeek: Math.round(billable.reduce((n, e) => n + (minutesOf(e) / 60) * rateFor(e.projectId), 0)),
      byDay: Array.from({ length: 7 }, (_, i) => {
        const date = isoDate(i - 6)
        return { date, minutes: db.time.filter((e) => isoDate(Math.round((new Date(e.startedAt).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / DAY)) === date).reduce((n, e) => n + minutesOf(e), 0) }
      }),
    },
    invoices: (() => {
      const s = invoiceSummary()
      return { outstanding: s.outstanding, outstandingCount: s.outstandingCount, overdue: s.overdue, overdueCount: s.overdueCount, paidThisMonth: s.paidThisMonth, draftCount: s.draftCount, unbilledAmount: s.unbilled.amount, unbilledMinutes: s.unbilled.minutes }
    })(),
    revenue: {
      paidByMonth: invoiceSummary().paidByMonth,
      wonThisMonth: won.filter((p) => p.updatedAt.slice(0, 7) === months[5]).reduce((n, p) => n + p.value, 0),
      wonByMonth: months.map((month, i) => ({ month, value: i < 5 ? base[i] : won.filter((p) => p.updatedAt.slice(0, 7) === month).reduce((n, p) => n + p.value, 0) })),
    },
    goal: incomeGoal(active),
    todayTasks: top.filter((t) => t.dueDate && t.dueDate <= t0 && (t.status !== 'done' || t.completedAt?.slice(0, 10) === t0)).map(viewTask),
    recentActivity: [...db.activities].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).slice(0, 10).map((a) => ({ ...a, prospectName: db.prospects.find((p) => p.id === a.prospectId)?.name ?? 'Unknown' })),
  }
}

/** Mirrors backend `dashboard/income-goal.ts`. */
function incomeGoal(active: ProspectRow[]): IncomeGoal | null {
  const target = db.user.monthlyIncomeGoal
  if (!target || target <= 0) return null
  const t0 = today()
  const month = t0.slice(0, 7)
  const [y, m] = month.split('-').map(Number)
  const total = new Date(y, m, 0).getDate()
  const monthEnd = `${month}-${String(total).padStart(2, '0')}`
  const day = Number(t0.slice(8, 10))
  const collected = invoiceSummary().paidThisMonth
  const invoicedDue = db.invoices.filter((r) => r.status === 'sent' && r.dueDate <= monthEnd).reduce((n, r) => n + computeTotals(r.items, r.taxRate, r.discount).total, 0)
  const pipelineWeighted = Math.round(active.filter((p) => p.expectedCloseDate && p.expectedCloseDate <= monthEnd).reduce((n, p) => n + (p.value * p.probability) / 100, 0) * 100) / 100
  const projected = Math.round((collected + invoicedDue + pipelineWeighted) * 100) / 100
  const remaining = Math.max(0, target - collected)
  const daysLeft = Math.max(1, total - day + 1)
  return {
    month,
    target,
    collected,
    invoicedDue,
    pipelineWeighted,
    projected,
    progress: Math.round((collected / target) * 1000) / 10,
    expectedProgress: Math.round((day / total) * 1000) / 10,
    remaining,
    daysLeft,
    neededPerDay: Math.round((remaining / daysLeft) * 100) / 100,
    status: collected >= target ? 'reached' : projected >= target ? 'on_track' : 'behind',
  }
}

/** Mirrors backend `dashboard/onboarding.ts`. */
function onboarding(): Onboarding {
  const u = db.user
  const steps: OnboardingStep[] = [
    { id: 'profile', title: 'Set your rate and business details', description: 'Your hourly rate drives earnings; business details print on invoices.', done: Boolean(u.businessName || u.paymentInstructions) || u.hourlyRate !== 50, href: '/settings' },
    { id: 'prospect', title: 'Add your first prospect', description: 'Track a lead from first contact to won, with follow-ups and notes.', done: db.prospects.length > 0, href: '/prospects' },
    { id: 'project', title: 'Create a project', description: 'Group tasks and time for a client, with a budget and a rate.', done: db.projects.length > 0, href: '/projects' },
    { id: 'task', title: 'Plan a task', description: 'Try quick-add: “Send proposal !high @friday #sales”.', done: db.tasks.length > 0, href: '/tasks' },
    { id: 'time', title: 'Track some time', description: 'Start a timer on a task or log hours you already worked.', done: db.time.length > 0, href: '/time' },
    { id: 'invoice', title: 'Send your first invoice', description: 'Turn unbilled time into a numbered invoice in two clicks.', done: db.invoices.length > 0, href: '/invoices' },
    { id: 'knowledge', title: 'Add a document to your knowledge base', description: 'Rate cards, past proposals and notes ground the copilot’s answers.', done: db.docs.length > 0, href: '/knowledge' },
    { id: 'goal', title: 'Set a monthly income goal', description: 'See every day whether you are on pace, from paid invoices and deals closing.', done: Boolean(u.monthlyIncomeGoal), href: '/settings#goal' },
  ]
  if (AI_ENABLED) steps.push({ id: 'copilot', title: 'Ask the copilot something', description: 'For example “What should I focus on today?”.', done: db.conversations.length > 0, href: '/copilot' })
  const completed = steps.filter((x) => x.done).length
  return { steps, completed, total: steps.length, progress: Math.round((completed / steps.length) * 100), allDone: completed === steps.length, dismissed: Boolean(db.onboardingDismissedAt) }
}

/** Mirrors backend `reports/timesheet.ts` (local dates, finished entries only). */
function timesheet(query: URLSearchParams): Timesheet {
  const monday = (() => {
    const d = new Date()
    const back = (d.getDay() + 6) % 7
    return isoDate(-back)
  })()
  const from = query.get('from') || monday
  const to = query.get('to') || (() => {
    const d = new Date(`${from}T12:00:00`)
    d.setDate(d.getDate() + 6)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })()
  const projectId = query.get('projectId')
  const prospectId = query.get('prospectId')
  const billable = (query.get('billable') as TimesheetBillable | null) ?? 'all'
  const days: string[] = []
  for (let d = new Date(`${from}T12:00:00`); days.length < 367; d.setDate(d.getDate() + 1)) {
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    if (key > to) break
    days.push(key)
  }
  const rows = db.time
    .filter((e) => e.endedAt)
    .filter((e) => {
      const day = localDay(e.startedAt)
      if (day < from || day > to) return false
      if (projectId && e.projectId !== projectId) return false
      if (prospectId) {
        const task = db.tasks.find((t) => t.id === e.taskId)
        if (projectProspect(e.projectId) !== prospectId && task?.prospectId !== prospectId) return false
      }
      if (billable === 'billable' && !e.billable) return false
      if (billable === 'non_billable' && e.billable) return false
      return true
    })
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
  const entries: TimesheetLine[] = rows.map((e) => {
    const project = db.projects.find((p) => p.id === e.projectId)
    const minutes = minutesOf(e)
    const rate = rateFor(e.projectId)
    return {
      id: e.id,
      date: localDay(e.startedAt),
      startedAt: e.startedAt,
      endedAt: e.endedAt!,
      minutes,
      description: e.description,
      taskId: e.taskId,
      taskTitle: db.tasks.find((t) => t.id === e.taskId)?.title ?? null,
      projectId: e.projectId,
      projectName: project?.name ?? null,
      clientName: prospectLabel(projectProspect(e.projectId)),
      billable: e.billable,
      rate,
      amount: e.billable ? Math.round((minutes / 60) * rate * 100) / 100 : 0,
      invoiceNumber: db.invoices.find((v) => v.id === e.invoiceId)?.number ?? null,
    }
  })
  const byProject = new Map<string, Timesheet['byProject'][number]>()
  const byTask = new Map<string, Timesheet['byTask'][number]>()
  for (const l of entries) {
    const key = l.projectId ?? '-'
    const p = byProject.get(key) ?? { projectId: l.projectId, projectName: l.projectName, color: db.projects.find((x) => x.id === l.projectId)?.color ?? null, clientName: l.clientName, minutes: 0, billableMinutes: 0, amount: 0, entries: 0 }
    p.minutes += l.minutes
    p.billableMinutes += l.billable ? l.minutes : 0
    p.amount = Math.round((p.amount + l.amount) * 100) / 100
    p.entries += 1
    byProject.set(key, p)
    const tKey = l.taskId ?? `-:${key}`
    const t = byTask.get(tKey) ?? { taskId: l.taskId, taskTitle: l.taskTitle, projectName: l.projectName, minutes: 0 }
    t.minutes += l.minutes
    byTask.set(tKey, t)
  }
  const byDay = days.map((date) => ({
    date,
    minutes: entries.filter((l) => l.date === date).reduce((n, l) => n + l.minutes, 0),
    billableMinutes: entries.filter((l) => l.date === date && l.billable).reduce((n, l) => n + l.minutes, 0),
  }))
  const minutes = entries.reduce((n, l) => n + l.minutes, 0)
  const billableMinutes = entries.filter((l) => l.billable).reduce((n, l) => n + l.minutes, 0)
  const project = db.projects.find((p) => p.id === projectId)
  const client = db.prospects.find((p) => p.id === prospectId)
  return {
    from,
    to,
    timezone: db.user.timezone,
    currency: db.user.currency,
    totals: { minutes, billableMinutes, nonBillableMinutes: minutes - billableMinutes, amount: Math.round(entries.reduce((n, l) => n + l.amount, 0) * 100) / 100, entries: entries.length, days: days.length, activeDays: byDay.filter((d) => d.minutes > 0).length },
    byProject: [...byProject.values()].sort((a, b) => b.minutes - a.minutes),
    byTask: [...byTask.values()].sort((a, b) => b.minutes - a.minutes).slice(0, 25),
    byDay,
    entries,
    filters: { projectId: project?.id ?? null, prospectId: client?.id ?? null, billable },
    project: project ? { id: project.id, name: project.name } : null,
    client: client ? { id: client.id, name: client.name, company: client.company } : null,
    freelancer: { name: db.user.name, businessName: db.user.businessName, email: db.user.email },
  }
}

// ── Invoices ─────────────────────────────────────────────────────────────────
const localDay = (ts: string) => isoDate(Math.round((new Date(ts).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / DAY))
const rateFor = (projectId: string | null) => db.projects.find((p) => p.id === projectId)?.hourlyRate ?? db.user.hourlyRate
const projectProspect = (projectId: string | null) => db.projects.find((p) => p.id === projectId)?.prospectId ?? null
const prospectLabel = (id: string | null) => {
  const p = db.prospects.find((x) => x.id === id)
  return p ? (p.company ?? p.name) : null
}

function viewInvoice(r: InvoiceRow): Invoice {
  const { items, ...rest } = r
  const status = viewStatus(r.status, r.dueDate, today())
  return {
    ...rest,
    status,
    projectName: db.projects.find((p) => p.id === r.projectId)?.name ?? null,
    amountDue: r.status === 'paid' ? 0 : r.total,
    daysOverdue: status === 'overdue' ? daysBetween(r.dueDate, today()) : 0,
    itemCount: items.length,
    billedMinutes: items.reduce((s, l) => s + (l.minutes ?? 0), 0),
  }
}

function invoiceDetail(r: InvoiceRow): InvoiceDetail {
  const u = db.user
  return {
    ...viewInvoice(r),
    items: r.items,
    from: { name: u.name, email: u.email, businessName: u.businessName, businessAddress: u.businessAddress, taxId: u.taxId, paymentInstructions: u.paymentInstructions },
    timeEntries: db.time.filter((e) => e.invoiceId === r.id).sort((a, b) => a.startedAt.localeCompare(b.startedAt)).map(viewTime),
  }
}

function unbilledEntries(f: { projectId?: string | null; prospectId?: string | null; from?: string | null; to?: string | null }) {
  return db.time.filter((e) => {
    if (!e.billable || !e.endedAt || e.invoiceId || minutesOf(e) <= 0) return false
    if (f.projectId && e.projectId !== f.projectId) return false
    if (f.prospectId && projectProspect(e.projectId) !== f.prospectId && db.tasks.find((t) => t.id === e.taskId)?.prospectId !== f.prospectId) return false
    const d = localDay(e.startedAt)
    return (!f.from || d >= f.from) && (!f.to || d <= f.to)
  })
}

function unbilled(f: Parameters<typeof unbilledEntries>[0], withEntries: boolean): UnbilledView {
  const entries = unbilledEntries(f)
  const groups = new Map<string, UnbilledGroup>()
  for (const e of entries) {
    const key = e.projectId ?? 'none'
    const prospectId = projectProspect(e.projectId)
    const g = groups.get(key) ?? { projectId: e.projectId, projectName: db.projects.find((p) => p.id === e.projectId)?.name ?? null, prospectId, prospectName: prospectLabel(prospectId), minutes: 0, amount: 0, entryCount: 0, rate: rateFor(e.projectId), oldestStartedAt: e.startedAt }
    g.minutes += minutesOf(e)
    g.amount = Math.round((g.minutes / 60) * g.rate * 100) / 100
    g.entryCount++
    if (e.startedAt < g.oldestStartedAt) g.oldestStartedAt = e.startedAt
    groups.set(key, g)
  }
  const list = [...groups.values()].sort((a, b) => b.amount - a.amount)
  return {
    minutes: list.reduce((s, g) => s + g.minutes, 0),
    amount: Math.round(list.reduce((s, g) => s + g.amount, 0) * 100) / 100,
    entryCount: entries.length,
    groups: list,
    ...(withEntries ? { entries: entries.sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map((e) => ({ ...viewTime(e), rate: rateFor(e.projectId), amount: Math.round((minutesOf(e) / 60) * rateFor(e.projectId) * 100) / 100 })) } : {}),
  }
}

function invoiceSummary(): InvoiceSummary {
  const views = db.invoices.map(viewInvoice)
  const open = views.filter((v) => v.status === 'sent' || v.status === 'overdue')
  const overdue = open.filter((v) => v.status === 'overdue')
  const now = new Date()
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })
  const paidIn = (m: string) => views.filter((v) => v.status === 'paid' && v.paidAt && localDay(v.paidAt).slice(0, 7) === m).reduce((s, v) => s + v.total, 0)
  const byClient = new Map<string, InvoiceSummary['byClient'][number]>()
  for (const v of open) {
    const key = v.prospectId ?? `name:${(v.clientCompany || v.clientName).toLowerCase()}`
    const c = byClient.get(key) ?? { key, clientName: v.clientName, clientCompany: v.clientCompany, prospectId: v.prospectId, outstanding: 0, overdue: 0, invoiceCount: 0, oldestDueDate: v.dueDate, maxDaysOverdue: 0 }
    c.outstanding += v.total
    if (v.status === 'overdue') c.overdue += v.total
    c.invoiceCount++
    if (v.dueDate < c.oldestDueDate) c.oldestDueDate = v.dueDate
    c.maxDaysOverdue = Math.max(c.maxDaysOverdue, v.daysOverdue)
    byClient.set(key, c)
  }
  const u = unbilled({}, false)
  const drafts = views.filter((v) => v.status === 'draft')
  const sum = (xs: Invoice[]) => Math.round(xs.reduce((s, v) => s + v.total, 0) * 100) / 100
  return {
    currency: db.user.currency,
    outstanding: sum(open),
    outstandingCount: open.length,
    overdue: sum(overdue),
    overdueCount: overdue.length,
    draftTotal: sum(drafts),
    draftCount: drafts.length,
    paidThisMonth: paidIn(months[5]),
    paidByMonth: months.map((month) => ({ month, value: paidIn(month) })),
    unbilled: { minutes: u.minutes, amount: u.amount, entryCount: u.entryCount },
    byClient: [...byClient.values()].sort((a, b) => b.overdue - a.overdue || b.outstanding - a.outstanding),
    otherCurrencies: [],
  }
}

type LineBody = { id?: string; description: string; quantity: number; unitPrice: number }

/** Recompute totals; returns an error message instead of throwing. */
function retotal(r: InvoiceRow): string | null {
  const t = computeTotals(r.items, r.taxRate, r.discount)
  if (r.discount > t.subtotal) return 'discount cannot exceed the subtotal'
  Object.assign(r, { subtotal: t.subtotal, taxAmount: t.taxAmount, total: t.total })
  return null
}

function releaseTime(invoiceId: string, keepItemIds: Set<string> = new Set()) {
  for (const e of db.time) if (e.invoiceId === invoiceId && !keepItemIds.has(e.invoiceItemId ?? '')) Object.assign(e, { invoiceId: null, invoiceItemId: null })
}

// ── Retrieval (toy hybrid scorer) ────────────────────────────────────────────
function corpus() {
  return [
    ...db.docs.map((d) => ({ sourceType: 'doc' as const, entityId: d.id, title: d.title, text: d.content, metadata: { kind: d.kind, prospectId: d.prospectId } })),
    ...db.prospects.map((p) => ({ sourceType: 'prospect' as const, entityId: p.id, title: `${p.name}${p.company ? ` (${p.company})` : ''}`, text: `${p.notes ?? ''} Stage ${p.stage}. Value ${p.value}.`, metadata: { stage: p.stage } })),
    ...db.activities.map((a) => ({ sourceType: 'activity' as const, entityId: a.id, title: `${a.type} · ${db.prospects.find((p) => p.id === a.prospectId)?.name ?? ''}`, text: a.content, metadata: { prospectId: a.prospectId, occurredAt: a.occurredAt } })),
    ...db.tasks.map((t) => ({ sourceType: 'task' as const, entityId: t.id, title: t.title, text: `${t.title}. ${t.description ?? ''}`, metadata: { projectId: t.projectId } })),
    ...db.projects.map((p) => ({ sourceType: 'project' as const, entityId: p.id, title: p.name, text: p.description ?? '', metadata: {} })),
  ]
}

function retrieve(query: string, k = 6, sourceTypes?: string[]): RetrievedChunk[] {
  const terms = query.toLowerCase().split(/\W+/).filter((w) => w.length > 2)
  return corpus()
    .filter((c) => !sourceTypes?.length || sourceTypes.includes(c.sourceType))
    .map((c) => {
      const hay = `${c.title} ${c.text}`.toLowerCase()
      const hits = terms.reduce((n, t) => n + (hay.split(t).length - 1), 0)
      const bm25 = hits ? Math.min(12, hits * 2.1 + Math.log1p(hits)) : 0
      const dense = Math.min(0.95, 0.25 + (hits ? 0.12 * hits : 0) + (c.sourceType === 'doc' ? 0.08 : 0))
      return { c, bm25, dense }
    })
    .filter((x) => x.bm25 > 0 || x.dense > 0.35)
    .sort((a, b) => b.bm25 + b.dense * 10 - (a.bm25 + a.dense * 10))
    .slice(0, k)
    .map(({ c, bm25, dense }, i) => {
      const rrf = 1 / (60 + i + 1) + 1 / (60 + i + 2)
      const rerank = Math.max(0.05, Math.min(0.99, dense * 0.8 + bm25 / 40))
      return {
        chunkId: `${c.sourceType}:${c.entityId}#0`,
        corpusId: `${c.sourceType}:${c.entityId}`,
        sourceType: c.sourceType,
        entityId: c.entityId,
        title: c.title,
        text: c.text.slice(0, 400),
        score: +rerank.toFixed(3),
        scores: { bm25: +bm25.toFixed(2), dense: +dense.toFixed(3), rrf: +rrf.toFixed(4), rerank: +rerank.toFixed(3) },
        metadata: c.metadata,
      }
    })
}

const toSources = (chunks: RetrievedChunk[]): SourceItem[] =>
  chunks.map((c, i) => ({ ref: i + 1, title: c.title, sourceType: c.sourceType, entityId: c.entityId, snippet: c.text.slice(0, 160), score: c.score, prospectId: (c.metadata.prospectId as string | null | undefined) ?? null }))

// ── Next best actions (simplified version of the backend rules) ────────────
function nextActions(): NextAction[] {
  const out: NextAction[] = []
  const prio = (score: number): NextAction['priority'] => (score >= 70 ? 'high' : score >= 50 ? 'medium' : 'low')
  for (const r of db.invoices.map(viewInvoice).filter((i) => i.status === 'overdue')) {
    const score = Math.min(95, 70 + r.daysOverdue)
    out.push({ id: `chase_invoice:${r.id}`, kind: 'chase_invoice', priority: prio(score), score, title: `Chase ${r.number} (${r.clientName})`, reason: `${r.daysOverdue} days overdue · ${r.total} ${r.currency} outstanding`, entity: { type: 'invoice', id: r.id, name: r.number }, href: `/invoices/${r.id}`, prompt: `Draft a friendly payment reminder for invoice ${r.number} to ${r.clientName}.` })
  }
  for (const t of db.tasks.filter((t) => !t.parentId && t.status !== 'done' && t.dueDate && t.dueDate < today())) {
    const days = daysBetween(t.dueDate!, today())
    const score = Math.min(85, 55 + days * 3 + (t.priority === 'urgent' ? 10 : t.priority === 'high' ? 5 : 0))
    out.push({ id: `overdue_task:${t.id}`, kind: 'overdue_task', priority: prio(score), score, title: `Finish or reschedule “${t.title}”`, reason: `${days} ${days === 1 ? 'day' : 'days'} overdue`, entity: { type: 'task', id: t.id, name: t.title }, href: `/tasks?task=${t.id}`, prompt: `Help me deal with my overdue task “${t.title}”: finish it today or suggest a realistic new due date.` })
  }
  for (const p of db.prospects.filter((p) => !['won', 'lost', 'lead'].includes(p.stage) && p.lastContactedAt && Date.now() - new Date(p.lastContactedAt).getTime() > 10 * DAY)) {
    const days = Math.round((Date.now() - new Date(p.lastContactedAt!).getTime()) / DAY)
    const score = Math.min(75, 40 + days + (p.stage === 'proposal' || p.stage === 'negotiation' ? 10 : 0))
    out.push({ id: `revive_cold_deal:${p.id}`, kind: 'revive_cold_deal', priority: prio(score), score, title: `Re-engage ${p.name}`, reason: `${p.stage} · no contact for ${days} days`, entity: { type: 'prospect', id: p.id, name: p.name }, href: `/prospects/${p.id}`, prompt: `${p.name} has gone quiet for ${days} days. Draft a short check-in email and schedule a follow-up.` })
  }
  return out.sort((a, b) => b.score - a.score)
}

// ── Agent chat (scripted SSE) ────────────────────────────────────────────────
const pendingActions = new Map<string, { name: string; input: Record<string, unknown> }>()

async function* agentScript(body: { conversationId?: string; message?: string; action?: { id: string; approved: boolean } }): AsyncGenerator<AgentEvent | { pause: number }> {
  yield { type: 'start', provider: 'mock', model: 'mock-agent-1' }
  if (body.action) {
    const pending = pendingActions.get(body.action.id)
    pendingActions.delete(body.action.id)
    if (!body.action.approved || !pending) {
      yield* say('No problem — I’ve left everything as it was.')
      return
    }
    const id = newId('tc')
    yield { type: 'tool_call', id, name: pending.name, input: pending.input }
    yield { pause: 500 }
    const taskId = String(pending.input.taskId ?? '')
    const task = db.tasks.find((t) => t.id === taskId)
    db.tasks = db.tasks.filter((t) => t.id !== taskId && t.parentId !== taskId)
    yield { type: 'tool_result', id, name: pending.name, ok: !!task, summary: task ? `Deleted “${task.title}”` : 'Task not found' }
    yield* say(task ? `Done — **${task.title}** has been deleted.` : 'I couldn’t find that task anymore.')
    return
  }

  const msg = (body.message ?? '').toLowerCase()
  if (msg.startsWith('remember')) {
    const content = (body.message ?? '').replace(/^remember( that)?:?\s*/i, '').trim()
    const id = newId('tc')
    yield { type: 'tool_call', id, name: 'remember', input: { content, category: 'preference' } }
    yield { pause: 300 }
    const existing = db.memories.find((m) => m.content.toLowerCase() === content.toLowerCase())
    if (!existing && content) db.memories.unshift({ id: newId('mem'), content, category: 'preference', source: 'agent', pinned: false, createdAt: iso(), updatedAt: iso() })
    yield { type: 'tool_result', id, name: 'remember', ok: !!content, summary: content ? `Saved to memory: “${content}”` : 'Nothing to remember' }
    yield* say(content ? `Got it — I’ll remember that ${content.charAt(0).toLowerCase()}${content.slice(1)}` : 'What should I remember?')
    return
  }
  if (msg.includes('fail')) {
    yield { type: 'status', text: 'Thinking…' }
    yield { pause: 400 }
    yield { type: 'error', message: 'The model provider timed out. Please try again.' }
    return
  }
  if (msg.includes('delete')) {
    const task = db.tasks.find((t) => !t.parentId && t.status === 'done') ?? db.tasks.find((t) => !t.parentId)
    if (!task) return yield* say('You have no tasks to delete.')
    const id = newId('act')
    pendingActions.set(id, { name: 'delete_task', input: { taskId: task.id } })
    yield* say('I can delete that for you — I just need your confirmation first.')
    yield { type: 'confirm', id, name: 'delete_task', input: { taskId: task.id }, summary: `Delete task “${task.title}”` }
    return
  }
  if (msg.includes('cold')) {
    const id = newId('tc')
    yield { type: 'status', text: 'Looking at your pipeline…' }
    yield { type: 'tool_call', id, name: 'list_prospects', input: {} }
    yield { pause: 600 }
    const cold = db.prospects.filter((p) => p.stage !== 'won' && p.stage !== 'lost' && (!p.lastContactedAt || Date.now() - new Date(p.lastContactedAt).getTime() > 7 * DAY))
    yield { type: 'tool_result', id, name: 'list_prospects', ok: true, summary: `${db.prospects.length} prospects, ${cold.length} not contacted in 7+ days` }
    yield* say(
      cold.length
        ? `These deals are going cold:\n\n${cold.map((p) => `- **${p.name}**${p.company ? ` (${p.company})` : ''} — ${p.stage}, ${p.lastContactedAt ? `last contact ${Math.round((Date.now() - new Date(p.lastContactedAt).getTime()) / DAY)} days ago` : 'never contacted'}`).join('\n')}\n\nWant me to schedule follow-ups for them?`
        : 'Nothing is going cold — every active deal was touched in the last week. 🎉',
    )
    return
  }
  if (msg.includes('task') && (msg.includes('create') || msg.includes('add') || msg.includes('remind'))) {
    const id = newId('tc')
    const title = (body.message ?? '').replace(/^(please )?(create|add)( a)? task( to)?:?/i, '').trim() || 'New task from Copilot'
    yield { type: 'tool_call', id, name: 'create_task', input: { title, priority: 'medium', dueDate: isoDate(1) } }
    yield { pause: 500 }
    const t: TaskRow = { id: newId('t'), title: title.charAt(0).toUpperCase() + title.slice(1), description: null, status: 'todo', priority: 'medium', dueDate: isoDate(1), estimateMinutes: null, projectId: null, prospectId: null, parentId: null, tags: [], position: db.tasks.length, completedAt: null, createdAt: iso(), updatedAt: iso() }
    db.tasks.push(t)
    yield { type: 'tool_result', id, name: 'create_task', ok: true, summary: `Created “${t.title}” due tomorrow`, data: viewTask(t) }
    yield* say(`Added **${t.title}** to your tasks, due tomorrow.`)
    return
  }
  if (msg.includes('promise') || msg.includes('acme') || msg.includes('rate') || msg.includes('note')) {
    yield { type: 'status', text: 'Searching your notes and pipeline…' }
    const id = newId('tc')
    yield { type: 'tool_call', id, name: 'search_knowledge', input: { query: body.message } }
    yield { pause: 700 }
    const chunks = retrieve(body.message ?? '', 3)
    yield { type: 'tool_result', id, name: 'search_knowledge', ok: true, summary: `${chunks.length} relevant passages` }
    yield { type: 'sources', items: toSources(chunks) }
    yield* say(
      chunks.length
        ? `Here’s what I found:\n\n- ${chunks.map((c, i) => `${c.text.split(/[.\n]/).find((s) => s.trim().length > 20)?.trim() ?? c.title} [${i + 1}]`).join('\n- ')}\n\nThe key commitment: send Acme the **revised SOW with a phased timeline by Friday** [1].`
        : 'I couldn’t find anything about that in your notes.',
    )
    return
  }
  if (msg.includes('draft') || msg.includes('email')) {
    const lead = [...db.prospects].filter((p) => p.stage !== 'won' && p.stage !== 'lost').sort((a, b) => viewProspect(b).score - viewProspect(a).score)[0]
    const id = newId('tc')
    yield { type: 'tool_call', id, name: 'draft_email', input: { prospectId: lead?.id, purpose: 'follow_up' } }
    yield { pause: 700 }
    yield { type: 'tool_result', id, name: 'draft_email', ok: true, summary: `Drafted a follow-up to ${lead?.name ?? 'your lead'}` }
    yield* say(`Here’s a draft for **${lead?.name}** — I haven’t sent anything:\n\n> **Subject:** Next steps on the ${lead?.company ?? ''} project\n>\n> Hi ${lead?.name.split(' ')[0]},\n>\n> Thanks again for the great conversation. I’ve put together the revised scope with a phased timeline — happy to walk you through it this week.\n>\n> Best,\n> ${db.user.name.split(' ')[0]}`)
    return
  }
  // Default: plan my day (multi-step → the agent shows its plan first)
  const planId = newId('tc')
  const plan = (statuses: PlanStep['status'][]): PlanStep[] =>
    ['Check today’s tasks and follow-ups', 'Look for promises in your notes', 'Order the day'].map((title, i) => ({ id: `s${i + 1}`, title, status: statuses[i] }))
  yield { type: 'tool_call', id: planId, name: 'update_plan', input: {} }
  yield { type: 'tool_result', id: planId, name: 'update_plan', ok: true, summary: 'Plan: 0/3 done' }
  yield { type: 'plan', steps: plan(['in_progress', 'pending', 'pending']) }
  yield { type: 'status', text: 'Reviewing your day…' }
  const ids = [newId('tc'), newId('tc')]
  yield { type: 'tool_call', id: ids[0], name: 'get_dashboard', input: {} }
  yield { type: 'tool_call', id: ids[1], name: 'list_follow_ups', input: { status: 'pending' } }
  yield { pause: 500 }
  const d = dashboard()
  yield { type: 'tool_result', id: ids[0], name: 'get_dashboard', ok: true, summary: `${d.tasks.dueToday} due today, ${d.tasks.overdue} overdue` }
  yield { pause: 250 }
  yield { type: 'tool_result', id: ids[1], name: 'list_follow_ups', ok: true, summary: `${d.followUps.upcoming.length} pending follow-ups` }
  yield { type: 'plan', steps: plan(['done', 'in_progress', 'pending']) }
  // Simulate a provider fallback: a second `start` must not create a new bubble.
  yield { type: 'start', provider: 'mock-fallback', model: 'mock-agent-2' }
  const chunks = retrieve('acme sow promised', 1)
  yield { type: 'sources', items: toSources(chunks) }
  const todo = d.todayTasks.filter((t) => t.status !== 'done')
  yield { type: 'plan', steps: plan(['done', 'done', 'done']) }
  yield* say(
    `Here’s a focused plan for today:\n\n${todo.map((t, i) => `${i + 1}. **${t.title}**${t.dueDate && t.dueDate < today() ? ' — overdue' : ''}`).join('\n') || '1. No tasks due — great day to prospect.'}\n\n**Follow-ups:** ${d.followUps.upcoming.slice(0, 2).map((f) => `${f.title} (${f.prospectName})`).join('; ') || 'none'}.\n\nRemember you promised Acme the revised SOW [1]. Block deep work for the chart components after lunch.`,
  )
}

async function* say(text: string): AsyncGenerator<AgentEvent | { pause: number }> {
  const parts = text.match(/[\s\S]{1,6}/g) ?? []
  for (const p of parts) {
    yield { type: 'text', delta: p }
    yield { pause: 14 }
  }
}

function chatStream(body: { conversationId?: string; message?: string; retryOf?: string; action?: { id: string; approved: boolean } }, signal?: AbortSignal | null) {
  const enc = new TextEncoder()
  let convId = body.conversationId && db.conversations.some((c) => c.id === body.conversationId) ? body.conversationId : undefined
  const firstTurn = !convId
  if (!convId) {
    convId = newId('c')
    db.conversations.unshift({ id: convId, title: (body.message ?? 'New chat').slice(0, 60), titleSource: 'auto', createdAt: iso(), updatedAt: iso() })
  }
  const conversationId = convId
  const messageId = newId('m')
  // Same rule as the API: a retry reuses the stored user message and replaces the answer it names.
  const thread = db.messages.filter((m) => m.conversationId === conversationId)
  let tail = thread.at(-1)
  if (body.retryOf && tail?.role === 'assistant' && tail.id === body.retryOf) tail = thread.at(-2)
  const reuse = !!body.message && !!body.retryOf && tail?.role === 'user' && tail.content === body.message
  if (reuse) db.messages = db.messages.filter((m) => !(m.conversationId === conversationId && m.id === body.retryOf))
  else if (body.message) db.messages.push({ id: newId('m'), conversationId, role: 'user', content: body.message, events: [], createdAt: iso() })
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const events: AgentEvent[] = []
      let content = ''
      let run: RunStats | null = null
      const started = performance.now()
      let firstToken: number | null = null
      let provider = 'mock'
      let model = 'mock-agent-1'
      const toolStarts = new Map<string, number>()
      const tools: RunStats['tools'] = []
      let outcome: RunStats['outcome'] = 'ok'
      let planned = false
      const send = (e: AgentEvent) => controller.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`))
      try {
        send({ type: 'conversation', conversationId, messageId })
        controller.enqueue(enc.encode(': keep-alive\n\n'))
        for await (const step of agentScript(body)) {
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
          if ('pause' in step) {
            await sleep(step.pause)
            continue
          }
          if (step.type === 'text') {
            content += step.delta
            firstToken ??= performance.now() - started
          } else events.push(step)
          if (step.type === 'start') {
            provider = step.provider
            model = step.model
          } else if (step.type === 'tool_call') toolStarts.set(step.id, performance.now())
          else if (step.type === 'tool_result') {
            const ms = Math.round(performance.now() - (toolStarts.get(step.id) ?? performance.now()))
            tools.push({ id: step.id, name: step.name, ok: step.ok, ms })
            send({ ...step, durationMs: ms })
            continue
          } else if (step.type === 'confirm') outcome = 'confirm'
          else if (step.type === 'error') outcome = 'error'
          else if (step.type === 'plan') planned = true
          send(step)
        }
        if (firstTurn && body.message) {
          const title = body.message.replace(/[?.!]+$/, '').split(/\s+/).slice(0, 6).join(' ')
          const conv = db.conversations.find((c) => c.id === conversationId)
          if (conv && conv.titleSource !== 'user') Object.assign(conv, { title: title.charAt(0).toUpperCase() + title.slice(1), titleSource: 'ai' })
          send({ type: 'title', title: conv?.title ?? title })
        }
        const words = content.split(/\s+/).length
        run = {
          provider,
          model,
          steps: tools.length ? 2 : 1,
          inputTokens: 1800 + tools.length * 450,
          outputTokens: Math.round(words * 1.3),
          cacheReadTokens: 1200,
          latencyMs: Math.round(performance.now() - started),
          firstTokenMs: firstToken === null ? null : Math.round(firstToken),
          toolsOffered: 14,
          toolSelection: 'auto',
          tools,
          retrieval: { searches: tools.filter((t) => t.name === 'search_knowledge').length, cacheHits: 0, ms: 0 },
          guardrails: { flagged: 0, blocked: 0, signals: [] },
          memory: { used: Math.min(3, db.memories.length), saved: tools.filter((t) => t.name === 'remember' && t.ok).length },
          plan: planned,
          outcome,
        }
        send({ type: 'run', ...run })
        send({ type: 'done' })
        events.push({ type: 'done' })
        controller.close()
      } catch (e) {
        controller.error(e)
      } finally {
        db.messages.push({ id: messageId, conversationId, role: 'assistant', content, events, run, feedback: null, createdAt: iso() })
        const conv = db.conversations.find((c) => c.id === conversationId)
        if (conv) conv.updatedAt = iso()
        save()
      }
    },
  })
}

// ── Router ───────────────────────────────────────────────────────────────────
type Handler = (ctx: { params: string[]; query: URLSearchParams; body: Record<string, unknown>; raw: RequestInit }) => Response | Promise<Response>
const routes: [string, RegExp, Handler][] = []
const on = (method: string, path: string, handler: Handler) => routes.push([method, new RegExp(`^${path.replace(/:\w+/g, '([^/]+)')}$`), handler])

// Recurring tasks: completing one creates the next occurrence (mirrors TasksService.onStatusChange).
function applyTaskPatch(t: TaskRow, body: Record<string, unknown>) {
  const before = t.status
  const { recurrence, ...rest } = body
  if (rest.status && rest.status !== t.status) t.completedAt = rest.status === 'done' ? iso() : null
  Object.assign(t, rest, { updatedAt: iso() })
  if (recurrence !== undefined) t.recurrence = recurrence ? normalizeRecurrence(recurrence as RecurrenceInput, t.dueDate) : null
  onStatusChange(t, before)
}
function onStatusChange(t: TaskRow, before: Task['status']) {
  if (before === t.status || !t.recurrence || t.parentId) return
  if (t.status === 'done' && !t.nextOccurrenceId) {
    t.recurrence = pinRecurrence(t.recurrence, t.dueDate ?? today())
    const due = nextOccurrence(t.recurrence, t.dueDate, today())
    if (!due) return
    const next: TaskRow = { ...t, id: newId('t'), status: 'todo', dueDate: due, completedAt: null, nextOccurrenceId: null, position: db.tasks.length, createdAt: iso(), updatedAt: iso() }
    db.tasks.push(next)
    for (const s of db.tasks.filter((x) => x.parentId === t.id)) db.tasks.push({ ...s, id: newId('t'), parentId: next.id, status: 'todo', completedAt: null, createdAt: iso(), updatedAt: iso() })
    t.nextOccurrenceId = next.id
  } else if (before === 'done' && t.nextOccurrenceId) {
    const next = db.tasks.find((x) => x.id === t.nextOccurrenceId)
    if (next && next.status === 'todo' && next.updatedAt === next.createdAt && !db.time.some((e) => e.taskId === next.id)) deleteTasks([next.id])
    t.nextOccurrenceId = null
  }
}
function deleteTasks(ids: string[]) {
  const gone = new Set(ids)
  for (const t of db.tasks) if (t.parentId && gone.has(t.parentId)) gone.add(t.id)
  db.tasks = db.tasks.filter((t) => !gone.has(t.id))
  for (const t of db.tasks) if (t.nextOccurrenceId && gone.has(t.nextOccurrenceId)) t.nextOccurrenceId = null
  for (const e of db.time) if (e.taskId && gone.has(e.taskId)) e.taskId = null
}

const authResponse = () => json({ accessToken: TOKEN, user: db.user })
on('GET', '/health', () => json({ status: 'ok', ai: { enabled: AI_ENABLED } }))
on('POST', '/auth/login', ({ body }) => (body.password === 'wrong' ? error(401, 'Invalid email or password') : authResponse()))
on('POST', '/auth/register', ({ body }) => {
  // Like the backend: the shared demo account's address can't be registered.
  if (String(body.email ?? '').trim().toLowerCase() === DEMO_EMAIL) return error(409, 'This email address is reserved for the demo account', 'Conflict')
  db = seed()
  db.user = { ...db.user, name: String(body.name), email: String(body.email), ...(typeof body.timezone === 'string' && body.timezone ? { timezone: body.timezone } : {}) }
  save()
  return authResponse()
})
on('POST', '/auth/demo', () => {
  db = seed()
  save()
  return authResponse()
})
on('GET', '/auth/me', () => json(db.user))
on('PATCH', '/auth/me', ({ body }) => {
  if (body.monthlyIncomeGoal !== undefined && body.monthlyIncomeGoal !== null && !(Number(body.monthlyIncomeGoal) >= 1)) return error(400, 'monthlyIncomeGoal must not be less than 1')
  db.user = { ...db.user, ...(body as object) }
  return json(db.user)
})
// Account security (Round 5). The mock's "current password" is "password123"; the demo account is not special here.
on('POST', '/auth/password', ({ body }) => {
  if (body.currentPassword !== 'password123') return error(401, 'Your current password is not correct', 'WRONG_PASSWORD')
  if (String(body.newPassword ?? '').length < 8) return error(400, 'newPassword must be between 8 and 128 characters')
  if (body.newPassword === body.currentPassword) return error(400, 'Choose a password that is different from the current one')
  return authResponse()
})
on('POST', '/auth/sessions/revoke', () => authResponse())
on('GET', '/auth/export', () => {
  const data = { prospects: db.prospects, activities: db.activities, followUps: db.followUps, projects: db.projects, tasks: db.tasks, timeEntries: db.time, invoices: db.invoices, knowledgeDocs: db.docs, conversations: db.conversations, chatMessages: db.messages, memories: db.memories, savedViews: db.views }
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]))
  return new Response(JSON.stringify({ format: 'freelancepilot-export', version: 1, exportedAt: iso(), user: db.user, counts, data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="freelancepilot-export-${today()}.json"` },
  })
})
on('DELETE', '/auth/me', ({ body }) => {
  if (body.password !== 'password123') return error(401, 'Your current password is not correct', 'WRONG_PASSWORD')
  db = seed()
  return json({ ok: true, ragPurged: true })
})
on('GET', '/onboarding', () => json(onboarding()))
on('PATCH', '/onboarding', ({ body }) => {
  db.onboardingDismissedAt = body.dismissed ? iso() : null
  return json(onboarding())
})
on('GET', '/reports/timesheet', ({ query }) => json(timesheet(query)))
on('GET', '/reports/timesheet\\.csv', ({ query }) => {
  const sheet = timesheet(query)
  const cell = (v: unknown) => (v === null || v === undefined ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v))
  const hours = (m: number) => Math.round((m / 60) * 100) / 100
  const lines = [
    ['Date', 'Project', 'Client', 'Task', 'Description', 'Hours', 'Billable', `Rate (${sheet.currency})`, `Amount (${sheet.currency})`, 'Invoice'],
    ...sheet.entries.map((l) => [l.date, l.projectName, l.clientName, l.taskTitle, l.description, hours(l.minutes), l.billable ? 'yes' : 'no', l.billable ? l.rate : null, l.billable ? l.amount : null, l.invoiceNumber]),
    ['Total', null, null, null, null, hours(sheet.totals.minutes), null, null, sheet.totals.amount, null],
  ]
  return new Response('\ufeff' + lines.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n', {
    status: 200,
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="timesheet-${sheet.from}-to-${sheet.to}.csv"` },
  })
})

// Tasks
on('GET', '/tasks', ({ query }) => {
  const q = query.get('q')
  const parentId = query.get('parentId')
  const includeDone = query.get('includeDone') !== 'false'
  const due = query.get('due')
  const t0 = today()
  // "This week" ends on Sunday (weeks start on Monday), like the server.
  const weekEnd = isoDate(6 - ((new Date().getDay() + 6) % 7))
  const list = db.tasks.filter(
    (t) =>
      (parentId ? t.parentId === parentId : !t.parentId) &&
      (!query.get('status') || t.status === query.get('status')) &&
      (!query.get('priority') || t.priority === query.get('priority')) &&
      (!query.get('projectId') || t.projectId === query.get('projectId')) &&
      (!query.get('prospectId') || t.prospectId === query.get('prospectId')) &&
      (includeDone || t.status !== 'done') &&
      (!query.get('tag') || t.tags.some((x) => x.toLowerCase() === query.get('tag')!.toLowerCase())) &&
      (query.get('recurring') !== 'true' || !!t.recurrence) &&
      (query.get('recurring') !== 'false' || !t.recurrence) &&
      matchesQ(q, t.title, t.description) &&
      (!due ||
        (due === 'today' && t.dueDate === t0) ||
        (due === 'overdue' && !!t.dueDate && t.dueDate < t0 && t.status !== 'done') ||
        (due === 'week' && !!t.dueDate && t.dueDate >= t0 && t.dueDate <= weekEnd) ||
        (due === 'none' && !t.dueDate)),
  )
  return json(list.sort((a, b) => a.position - b.position).map(viewTask))
})
on('POST', '/tasks', ({ body }) => {
  const t: TaskRow = { id: newId('t'), title: String(body.title), description: null, status: 'todo', priority: 'medium', dueDate: null, estimateMinutes: null, projectId: null, prospectId: null, parentId: null, tags: [], position: db.tasks.length, completedAt: null, createdAt: iso(), updatedAt: iso(), ...(body as Partial<TaskRow>) }
  t.recurrence = body.recurrence ? normalizeRecurrence(body.recurrence as RecurrenceInput, t.dueDate) : null
  if (t.status === 'done') t.completedAt = iso()
  db.tasks.push(t)
  return json(viewTask(t), 201)
})
on('POST', '/tasks/reorder', ({ body }) => {
  for (const item of body.items as { id: string; status: Task['status']; position: number }[]) {
    const t = db.tasks.find((x) => x.id === item.id)
    if (!t) continue
    const before = t.status
    if (t.status !== item.status) t.completedAt = item.status === 'done' ? iso() : null
    t.status = item.status
    t.position = item.position
    onStatusChange(t, before)
  }
  return ok()
})
on('POST', '/tasks/bulk', ({ body }) => {
  const ids = [...new Set((body.ids as string[]) ?? [])]
  const found = ids.map((id) => db.tasks.find((t) => t.id === id))
  if (!ids.length || found.some((t) => !t)) return error(404, 'One or more tasks were not found')
  if (body.action === 'delete') {
    deleteTasks(ids)
    return json({ ok: true, updated: 0, deleted: ids.length, spawned: 0, tasks: [] })
  }
  const { addTags, ...patch } = (body.patch ?? {}) as Record<string, unknown> & { addTags?: string[] }
  if (!Object.keys(patch).length && !addTags?.length) return error(400, 'Nothing to change')
  const countBefore = db.tasks.length
  for (const t of found as TaskRow[]) {
    applyTaskPatch(t, patch)
    if (addTags?.length) t.tags = [...new Set([...t.tags, ...addTags])]
  }
  return json({ ok: true, updated: ids.length, deleted: 0, spawned: db.tasks.length - countBefore, tasks: (found as TaskRow[]).map(viewTask) })
})
on('GET', '/tasks/:id', ({ params }) => {
  const t = db.tasks.find((x) => x.id === params[0])
  if (!t) return error(404, 'Task not found')
  return json({ ...viewTask(t), subtasks: db.tasks.filter((s) => s.parentId === t.id).sort((a, b) => a.position - b.position).map(viewTask) })
})
on('PATCH', '/tasks/:id', ({ params, body }) => {
  const t = db.tasks.find((x) => x.id === params[0])
  if (!t) return error(404, 'Task not found')
  applyTaskPatch(t, body)
  return json(viewTask(t))
})
on('DELETE', '/tasks/:id', ({ params }) => {
  deleteTasks([params[0]])
  return ok()
})


// ── Round 4: pipeline analytics, duplicates, import/export, templates ───────
const MERGE_FIELDS = ['name', 'company', 'email', 'phone', 'website', 'source', 'stage', 'value', 'probability', 'expectedCloseDate', 'lostReason'] as const
const OPEN_STAGES: ProspectStage[] = ['lead', 'contacted', 'qualified', 'proposal', 'negotiation']

function pipelineAnalytics(months: number): PipelineAnalytics {
  const views = db.prospects.map(viewProspect)
  const open = views.filter((p) => OPEN_STAGES.includes(p.stage))
  const won = views.filter((p) => p.stage === 'won')
  const lost = views.filter((p) => p.stage === 'lost')
  const reachedIdx = (p: Prospect) => (p.stage === 'lost' ? Math.max(0, PROSPECT_STAGES.indexOf((p.lostReason ? 'proposal' : 'lead') as ProspectStage)) : PROSPECT_STAGES.indexOf(p.stage))
  const funnelStages: ProspectStage[] = ['lead', 'contacted', 'qualified', 'proposal', 'negotiation', 'won']
  let prev = 0
  const funnel = funnelStages.map((stage, i) => {
    const reached = views.filter((p) => reachedIdx(p) >= i).length
    const step = { stage, reached, value: views.filter((p) => reachedIdx(p) >= i).reduce((n, p) => n + p.value, 0), current: views.filter((p) => p.stage === stage).length, conversion: i === 0 || !prev ? null : Math.round((reached / prev) * 1000) / 10 }
    prev = reached
    return step
  })
  const velocity = OPEN_STAGES.map((stage, i) => ({ stage, avgDays: [6, 5, 8, 12, 9][i], medianDays: [5, 4, 7, 11, 8][i], samples: 3, openDeals: open.filter((p) => p.stage === stage).length, openAvgDays: open.filter((p) => p.stage === stage).length ? Math.round(open.filter((p) => p.stage === stage).reduce((n, p) => n + p.daysInStage, 0) / open.filter((p) => p.stage === stage).length) : null }))
  const sources = [...new Set(views.map((p) => p.source))]
  const bySource = sources.map((source) => {
    const ps = views.filter((p) => p.source === source)
    const w = ps.filter((p) => p.stage === 'won').length
    const l = ps.filter((p) => p.stage === 'lost').length
    const wonValue = ps.filter((p) => p.stage === 'won').reduce((n, p) => n + p.value, 0)
    return { source, deals: ps.length, open: ps.filter((p) => OPEN_STAGES.includes(p.stage)).length, won: w, lost: l, winRate: w + l ? Math.round((w / (w + l)) * 1000) / 10 : null, wonValue, pipelineValue: ps.filter((p) => OPEN_STAGES.includes(p.stage)).reduce((n, p) => n + p.value, 0), avgDealSize: w ? wonValue / w : null }
  }).sort((a, b) => b.wonValue - a.wonValue || b.deals - a.deals)
  const month = (offset: number) => {
    const d = new Date()
    d.setUTCDate(1)
    d.setUTCMonth(d.getUTCMonth() + offset)
    return d.toISOString().slice(0, 7)
  }
  const forecastMonths = [0, 1, 2, 3, 4, 5].map((i) => {
    const m = month(i)
    const deals = open.filter((p) => p.expectedCloseDate && (i === 0 ? p.expectedCloseDate.slice(0, 7) <= m : p.expectedCloseDate.slice(0, 7) === m))
    return { month: m, won: i === 0 ? won.reduce((n, p) => n + p.value, 0) : 0, weighted: deals.reduce((n, p) => n + (p.value * p.probability) / 100, 0), bestCase: deals.reduce((n, p) => n + p.value, 0), deals: deals.length, overdueDeals: i === 0 ? deals.filter((p) => p.expectedCloseDate! < today()).length : 0 }
  })
  const unscheduled = open.filter((p) => !p.expectedCloseDate)
  const stale = open.filter((p) => p.stale)
  const reasons = new Map<string, { reason: string; count: number; value: number }>()
  for (const p of lost) {
    const r = reasons.get(p.lostReason ?? 'No reason given') ?? { reason: p.lostReason ?? 'No reason given', count: 0, value: 0 }
    r.count += 1
    r.value += p.value
    reasons.set(r.reason, r)
  }
  return {
    generatedAt: iso(),
    months,
    from: `${month(1 - months)}-01`,
    today: today(),
    summary: {
      openDeals: open.length,
      pipelineValue: open.reduce((n, p) => n + p.value, 0),
      weightedValue: Math.round(open.reduce((n, p) => n + (p.value * p.probability) / 100, 0)),
      won: won.length,
      lost: lost.length,
      winRate: won.length + lost.length ? Math.round((won.length / (won.length + lost.length)) * 1000) / 10 : null,
      wonValue: won.reduce((n, p) => n + p.value, 0),
      avgDealSize: won.length ? won.reduce((n, p) => n + p.value, 0) / won.length : null,
      avgCycleDays: 38,
      staleCount: stale.length,
      staleValue: stale.reduce((n, p) => n + p.value, 0),
      weightedNext90Days: Math.round(forecastMonths.slice(0, 3).reduce((n, m) => n + m.weighted, 0)),
    },
    funnel,
    velocity,
    bySource,
    forecast: { months: forecastMonths, unscheduled: { deals: unscheduled.length, value: unscheduled.reduce((n, p) => n + p.value, 0), weighted: unscheduled.reduce((n, p) => n + (p.value * p.probability) / 100, 0) } },
    lostReasons: [...reasons.values()],
    staleDeals: stale.map((p) => ({ id: p.id, name: p.name, company: p.company, stage: p.stage, value: p.value, probability: p.probability, ...p.stale! })),
  }
}

function duplicateGroups() {
  const groups: { reason: 'same_email' | 'same_name_company' | 'same_name'; label: string; prospects: Prospect[] }[] = []
  const seen = new Set<string>()
  const byEmail = new Map<string, ProspectRow[]>()
  for (const p of db.prospects) if (p.email) byEmail.set(p.email.toLowerCase(), [...(byEmail.get(p.email.toLowerCase()) ?? []), p])
  for (const ps of byEmail.values()) if (ps.length > 1) {
    groups.push({ reason: 'same_email', label: 'Same email', prospects: ps.map(viewProspect) })
    ps.forEach((p) => seen.add(p.id))
  }
  const byName = new Map<string, ProspectRow[]>()
  for (const p of db.prospects.filter((x) => !seen.has(x.id))) byName.set(p.name.toLowerCase(), [...(byName.get(p.name.toLowerCase()) ?? []), p])
  for (const ps of byName.values()) if (ps.length > 1) groups.push({ reason: 'same_name', label: 'Same name', prospects: ps.map(viewProspect) })
  return groups
}

function parseCsvText(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const src = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      if (row.some((x) => x.trim())) rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  row.push(cell)
  if (row.some((x) => x.trim())) rows.push(row)
  return rows
}

const IMPORT_FIELDS = {
  prospects: [
    { key: 'name', label: 'Name', required: true, synonyms: ['name', 'full name', 'contact', 'client'] },
    { key: 'company', label: 'Company', required: false, synonyms: ['company', 'organization', 'organisation', 'account'] },
    { key: 'email', label: 'Email', required: false, synonyms: ['email', 'e-mail', 'email address'] },
    { key: 'phone', label: 'Phone', required: false, synonyms: ['phone', 'mobile', 'telephone'] },
    { key: 'value', label: 'Value', required: false, synonyms: ['value', 'deal value', 'amount', 'budget'] },
    { key: 'stage', label: 'Stage', required: false, synonyms: ['stage', 'status'] },
    { key: 'expectedCloseDate', label: 'Expected close date', required: false, synonyms: ['expected close date', 'close date'] },
    { key: 'tags', label: 'Tags', required: false, synonyms: ['tags', 'labels'] },
  ],
  tasks: [
    { key: 'title', label: 'Title', required: true, synonyms: ['title', 'task', 'name'] },
    { key: 'priority', label: 'Priority', required: false, synonyms: ['priority'] },
    { key: 'dueDate', label: 'Due date', required: false, synonyms: ['due date', 'due', 'deadline'] },
    { key: 'status', label: 'Status', required: false, synonyms: ['status'] },
  ],
} as const

function analyseImport(entity: 'prospects' | 'tasks', csv: string, mapping?: Record<string, string>) {
  const [headers = [], ...data] = parseCsvText(csv)
  const fields = IMPORT_FIELDS[entity]
  const suggested: Record<string, string> = {}
  for (const f of fields) {
    const h = headers.find((x) => (f.synonyms as readonly string[]).includes(x.trim().toLowerCase()) && !Object.values(suggested).includes(x))
    if (h) suggested[f.key] = h
  }
  const map = mapping ?? suggested
  const rows: (ImportRowPreview & { raw: Record<string, string> })[] = data.map((cells, i) => {
    const raw: Record<string, string> = {}
    for (const [key, header] of Object.entries(map)) {
      const idx = headers.indexOf(header)
      if (idx >= 0 && cells[idx]?.trim()) raw[key] = cells[idx].trim()
    }
    const errors = fields.filter((f) => f.required && !raw[f.key]).map((f) => `${f.label} is required`)
    const value: Record<string, unknown> = { ...raw }
    if (raw.value) value.value = Number(raw.value.replace(/[^\d.]/g, '')) || 0
    if (raw.tags) value.tags = raw.tags.split(/[;,|]/).map((t) => t.trim()).filter(Boolean)
    const dup = entity === 'prospects' && raw.email ? db.prospects.find((p) => p.email?.toLowerCase() === raw.email.toLowerCase()) : undefined
    return { row: i + 1, status: errors.length ? 'invalid' : dup ? 'duplicate' : 'new', data: value, errors, warnings: [], duplicateOf: dup ? { id: dup.id, label: dup.name, row: null } : null, raw }
  })
  const counts = { new: rows.filter((r) => r.status === 'new').length, duplicate: rows.filter((r) => r.status === 'duplicate').length, invalid: rows.filter((r) => r.status === 'invalid').length }
  const preview: ImportPreview = { entity, headers, mapping: map, suggestedMapping: suggested, fields: fields.map((f) => ({ key: f.key, label: f.label, required: f.required })), totalRows: rows.length, counts, rows: rows.slice(0, 200).map(({ raw: _raw, ...r }) => r) }
  return { preview, rows }
}

// Mirrors backend/src/common/utils/csv.ts `csvCell`.
const csvCell = (v: unknown) => {
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : ''
  const s = Array.isArray(v) ? v.join('; ') : v === null || v === undefined ? '' : String(v)
  const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return /[",\r\n;\t]/.test(safe) || safe !== safe.trim() ? `"${safe.replace(/"/g, '""')}"` : safe
}

// Prospects
on('GET', '/prospects', ({ query }) => {
  const list = db.prospects.filter((p) => (!query.get('stage') || p.stage === query.get('stage')) && (!query.get('source') || p.source === query.get('source')) && matchesQ(query.get('q'), p.name, p.company, p.email))
  const views = list.sort((a, b) => PROSPECT_STAGES.indexOf(a.stage) - PROSPECT_STAGES.indexOf(b.stage) || a.position - b.position).map(viewProspect)
  return json(query.get('stale') === 'true' ? views.filter((v) => v.stale) : views)
})
on('GET', '/prospects/analytics', ({ query }) => json(pipelineAnalytics(Number(query.get('months') ?? 6))))
on('GET', '/prospects/duplicates', () => json(duplicateGroups()))
on('POST', '/prospects/:id/merge', ({ params, body }) => {
  const target = db.prospects.find((x) => x.id === params[0])
  const source = db.prospects.find((x) => x.id === body.sourceId)
  if (!target || !source) return error(404, 'Prospect not found')
  if (target.id === source.id) return error(400, 'Pick two different prospects to merge')
  const fields = (body.fields ?? {}) as Record<string, 'target' | 'source'>
  const t = target as unknown as Record<string, unknown>
  const src = source as unknown as Record<string, unknown>
  for (const f of MERGE_FIELDS) {
    const empty = t[f] === null || t[f] === undefined || t[f] === '' || t[f] === 0
    if (fields[f] === 'source' || (fields[f] !== 'target' && empty && src[f] !== null && src[f] !== undefined && src[f] !== '')) t[f] = src[f]
  }
  target.tags = [...new Set([...target.tags, ...source.tags])]
  if (source.notes) target.notes = [target.notes, `— Merged from ${source.name}${source.company ? ` (${source.company})` : ''} —\n${source.notes}`].filter(Boolean).join('\n\n')
  for (const a of db.activities) if (a.prospectId === source.id) a.prospectId = target.id
  for (const f of db.followUps) if (f.prospectId === source.id) f.prospectId = target.id
  for (const x of db.tasks) if (x.prospectId === source.id) x.prospectId = target.id
  for (const x of db.projects) if (x.prospectId === source.id) x.prospectId = target.id
  for (const x of db.docs) if (x.prospectId === source.id) x.prospectId = target.id
  for (const x of db.invoices) if (x.prospectId === source.id) x.prospectId = target.id
  db.prospects = db.prospects.filter((x) => x.id !== source.id)
  logActivity(target.id, 'note', `Merged duplicate ${source.name}${source.company ? ` (${source.company})` : ''}`)
  return json({
    ...viewProspect(target),
    activities: db.activities.filter((a) => a.prospectId === target.id).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)),
    followUps: db.followUps.filter((f) => f.prospectId === target.id).map(viewFollowUp),
    tasks: db.tasks.filter((x) => x.prospectId === target.id && !x.parentId).map(viewTask),
    projects: db.projects.filter((x) => x.prospectId === target.id).map(viewProject),
  })
})
on('POST', '/prospects', ({ body }) => {
  const stage = (body.stage as ProspectStage) ?? 'lead'
  const p: ProspectRow = { id: newId('p'), name: String(body.name), company: null, email: null, phone: null, website: null, source: 'other', stage, value: 0, probability: STAGE_PROBABILITY[stage], tags: [], notes: null, lastContactedAt: null, lostReason: null, position: db.prospects.filter((x) => x.stage === stage).length, createdAt: iso(), updatedAt: iso(), ...(body as Partial<ProspectRow>) }
  db.prospects.push(p)
  return json(viewProspect(p), 201)
})
on('POST', '/prospects/reorder', ({ body }) => {
  for (const item of body.items as { id: string; stage: ProspectStage; position: number }[]) {
    const p = db.prospects.find((x) => x.id === item.id)
    if (!p) continue
    changeStage(p, item.stage)
    p.position = item.position
    p.updatedAt = iso()
  }
  return ok()
})
on('GET', '/prospects/:id', ({ params }) => {
  const p = db.prospects.find((x) => x.id === params[0])
  if (!p) return error(404, 'Prospect not found')
  return json({
    ...viewProspect(p),
    activities: db.activities.filter((a) => a.prospectId === p.id).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)),
    followUps: db.followUps.filter((f) => f.prospectId === p.id).sort((a, b) => a.dueAt.localeCompare(b.dueAt)).map(viewFollowUp),
    tasks: db.tasks.filter((t) => t.prospectId === p.id && !t.parentId).map(viewTask),
    projects: db.projects.filter((x) => x.prospectId === p.id).map(viewProject),
  })
})
on('PATCH', '/prospects/:id', ({ params, body }) => {
  const p = db.prospects.find((x) => x.id === params[0])
  if (!p) return error(404, 'Prospect not found')
  const { stage, probability, ...rest } = body as Partial<ProspectRow>
  if (stage) changeStage(p, stage, probability)
  else if (probability !== undefined) p.probability = probability
  Object.assign(p, rest, { updatedAt: iso() })
  return json(viewProspect(p))
})
on('DELETE', '/prospects/:id', ({ params }) => {
  db.prospects = db.prospects.filter((p) => p.id !== params[0])
  db.followUps = db.followUps.filter((f) => f.prospectId !== params[0])
  db.activities = db.activities.filter((a) => a.prospectId !== params[0])
  for (const i of db.invoices) if (i.prospectId === params[0]) i.prospectId = null
  return ok()
})
on('GET', '/prospects/:id/activities', ({ params }) => json(db.activities.filter((a) => a.prospectId === params[0]).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))))
on('POST', '/prospects/:id/activities', ({ params, body }) => {
  const p = db.prospects.find((x) => x.id === params[0])
  if (!p) return error(404, 'Prospect not found')
  const a: Activity = { id: newId('a'), prospectId: p.id, type: body.type as Activity['type'], content: String(body.content), occurredAt: (body.occurredAt as string) ?? iso(), createdAt: iso() }
  db.activities.unshift(a)
  if (a.type !== 'note' && a.type !== 'stage_change') p.lastContactedAt = a.occurredAt
  return json(a, 201)
})

// Follow-ups
on('GET', '/follow-ups', ({ query }) => {
  const status = query.get('status') ?? 'pending'
  const t0 = new Date().toDateString()
  const list = db.followUps.filter(
    (f) =>
      (!query.get('prospectId') || f.prospectId === query.get('prospectId')) &&
      (status === 'all' ||
        (status === 'pending' && !f.done) ||
        (status === 'done' && f.done) ||
        (status === 'overdue' && !f.done && new Date(f.dueAt).getTime() < Date.now()) ||
        (status === 'today' && !f.done && new Date(f.dueAt).toDateString() === t0)),
  )
  return json(list.sort((a, b) => a.dueAt.localeCompare(b.dueAt)).map(viewFollowUp))
})
on('POST', '/follow-ups', ({ body }) => {
  const f = { id: newId('f'), prospectId: String(body.prospectId), title: String(body.title), channel: (body.channel as FollowUp['channel']) ?? 'email', dueAt: String(body.dueAt), done: false, completedAt: null, createdAt: iso() }
  db.followUps.push(f)
  return json(viewFollowUp(f), 201)
})
on('PATCH', '/follow-ups/:id', ({ params, body }) => {
  const f = db.followUps.find((x) => x.id === params[0])
  if (!f) return error(404, 'Follow-up not found')
  if (body.done !== undefined) f.completedAt = body.done ? iso() : null
  Object.assign(f, body)
  return json(viewFollowUp(f))
})
on('DELETE', '/follow-ups/:id', ({ params }) => {
  db.followUps = db.followUps.filter((f) => f.id !== params[0])
  return ok()
})

// Projects
on('GET', '/projects', ({ query }) => json(db.projects.filter((p) => !query.get('status') || p.status === query.get('status')).map(viewProject)))
on('POST', '/projects', ({ body }) => {
  const p = { id: newId('pr'), name: String(body.name), description: null, status: 'planning' as const, prospectId: null, budget: null, hourlyRate: null, color: '#6366f1', startDate: null, dueDate: null, createdAt: iso(), updatedAt: iso(), ...(body as object) }
  db.projects.push(p)
  return json(viewProject(p), 201)
})
on('GET', '/projects/:id', ({ params }) => {
  const p = db.projects.find((x) => x.id === params[0])
  if (!p) return error(404, 'Project not found')
  return json({ ...viewProject(p), tasks: db.tasks.filter((t) => t.projectId === p.id && !t.parentId).sort((a, b) => a.position - b.position).map(viewTask) })
})
on('PATCH', '/projects/:id', ({ params, body }) => {
  const p = db.projects.find((x) => x.id === params[0])
  if (!p) return error(404, 'Project not found')
  Object.assign(p, body, { updatedAt: iso() })
  return json(viewProject(p))
})
on('DELETE', '/projects/:id', ({ params }) => {
  db.projects = db.projects.filter((p) => p.id !== params[0])
  for (const i of db.invoices) if (i.projectId === params[0]) i.projectId = null
  return ok()
})

// Time
on('GET', '/time-entries/running', () => {
  const r = db.time.find((e) => !e.endedAt)
  return r ? json(viewTime(r)) : json(null)
})
on('POST', '/time-entries/start', ({ body }) => {
  stopRunning()
  const e: MockDb['time'][number] = { id: newId('te'), description: null, taskId: null, projectId: null, billable: true, ...(body as object), invoiceId: null, startedAt: iso(), endedAt: null, createdAt: iso() }
  if (e.taskId && !e.projectId) e.projectId = db.tasks.find((t) => t.id === e.taskId)?.projectId ?? null
  db.time.push(e)
  return json(viewTime(e), 201)
})
on('POST', '/time-entries/stop', () => {
  const r = stopRunning()
  return json(r ? viewTime(r) : null)
})
on('GET', '/time-entries', ({ query }) => {
  const from = query.get('from')
  const to = query.get('to')
  const list = db.time.filter((e) => {
    const d = isoDate(Math.round((new Date(e.startedAt).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / DAY))
    return (!from || d >= from) && (!to || d <= to) && (!query.get('projectId') || e.projectId === query.get('projectId')) && (!query.get('taskId') || e.taskId === query.get('taskId'))
  })
  return json(list.sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map(viewTime))
})
on('POST', '/time-entries', ({ body }) => {
  const e = { id: newId('te'), description: null, taskId: null, projectId: null, billable: true, ...(body as object), invoiceId: null, startedAt: String(body.startedAt), endedAt: String(body.endedAt), createdAt: iso() }
  db.time.push(e)
  return json(viewTime(e), 201)
})
const billedConflict = (e: MockDb['time'][number], verb: string) =>
  error(409, `This time entry is billed on invoice ${db.invoices.find((i) => i.id === e.invoiceId)?.number ?? ''}. Remove it from the draft invoice (or delete the draft) to ${verb} it.`, 'Conflict')
on('PATCH', '/time-entries/:id', ({ params, body }) => {
  const e = db.time.find((x) => x.id === params[0])
  if (!e) return error(404, 'Entry not found')
  if (e.invoiceId && Object.keys(body).some((k) => k !== 'description')) return billedConflict(e, 'change')
  Object.assign(e, body)
  return json(viewTime(e))
})
on('DELETE', '/time-entries/:id', ({ params }) => {
  const billed = db.time.find((e) => e.id === params[0] && e.invoiceId)
  if (billed) return billedConflict(billed, 'delete')
  db.time = db.time.filter((e) => e.id !== params[0])
  return ok()
})

// Invoices
on('GET', '/invoices', ({ query }) => {
  const status = query.get('status')
  const list = db.invoices
    .map(viewInvoice)
    .filter(
      (v) =>
        (!status || v.status === status || (status === 'outstanding' && (v.status === 'sent' || v.status === 'overdue'))) &&
        (!query.get('prospectId') || v.prospectId === query.get('prospectId')) &&
        (!query.get('projectId') || v.projectId === query.get('projectId')) &&
        matchesQ(query.get('q'), v.number, v.clientName, v.clientCompany),
    )
  return json(list.sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.number.localeCompare(a.number)))
})
on('GET', '/invoices/summary', () => json(invoiceSummary()))
on('GET', '/invoices/unbilled', ({ query }) =>
  json(unbilled({ projectId: query.get('projectId'), prospectId: query.get('prospectId'), from: query.get('from'), to: query.get('to') }, query.get('entries') !== 'false')),
)
on('POST', '/invoices', ({ body }) => {
  const projectId = (body.projectId as string | null) ?? null
  const project = db.projects.find((p) => p.id === projectId)
  if (projectId && !project) return error(404, 'Project not found')
  const prospectId = (body.prospectId as string | null) ?? project?.prospectId ?? null
  const prospect = db.prospects.find((p) => p.id === prospectId)
  const clientName = (body.clientName as string | undefined)?.trim() || prospect?.name
  if (!clientName) return error(400, 'clientName is required when the invoice is not linked to a prospect', 'Bad Request')
  const id = newId('inv')
  let entries: MockDb['time'] = []
  if (Array.isArray(body.timeEntryIds)) {
    entries = db.time.filter((e) => (body.timeEntryIds as string[]).includes(e.id))
    const bad = entries.find((e) => e.invoiceId || !e.endedAt || !e.billable)
    if (bad) return error(409, 'Some time entries are already invoiced, still running or not billable', 'Conflict')
  } else if (body.includeUnbilledTime) {
    if (!projectId && !prospectId) return error(400, 'Pass projectId or prospectId to include unbilled time', 'Bad Request')
    entries = unbilledEntries({ projectId, prospectId: projectId ? null : prospectId, from: body.from as string, to: body.to as string })
  }
  const groups = new Map<string, MockDb['time']>()
  for (const e of entries) {
    const key = `${e.taskId ?? `p:${e.projectId}`}@${rateFor(e.projectId)}`
    groups.set(key, [...(groups.get(key) ?? []), e])
  }
  const items: InvoiceItem[] = []
  for (const group of groups.values()) {
    const minutes = group.reduce((s, e) => s + minutesOf(e), 0)
    const first = group[0]
    const rate = rateFor(first.projectId)
    const task = db.tasks.find((t) => t.id === first.taskId)
    const project = db.projects.find((p) => p.id === first.projectId)
    const qty = hoursFromMinutes(minutes)
    const itemId = newId('li')
    items.push({ id: itemId, description: task?.title ?? (project ? `${project.name}: ${[...new Set(group.map((e) => e.description).filter(Boolean))].slice(0, 3).join('; ') || 'Professional services'}` : 'Professional services'), quantity: qty, unitPrice: rate, amount: lineAmount(qty, rate), source: 'time', minutes })
    for (const e of group) Object.assign(e, { invoiceId: id, invoiceItemId: itemId })
  }
  for (const l of (body.items as LineBody[] | undefined) ?? []) items.push({ id: newId('li'), description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, amount: lineAmount(l.quantity, l.unitPrice), source: 'manual', minutes: null })
  if (!items.length) {
    releaseTime(id)
    return error(400, body.includeUnbilledTime ? 'There is no unbilled billable time to invoice, and no line items were given' : 'Add at least one line item or some time entries', 'Bad Request')
  }
  const issueDate = (body.issueDate as string) || today()
  const due = new Date(`${issueDate}T12:00:00`)
  due.setDate(due.getDate() + db.user.paymentTermsDays)
  const r: InvoiceRow = {
    id,
    number: nextInvoiceNumber(db.invoices.map((i) => i.number), Number(issueDate.slice(0, 4))),
    status: 'draft',
    prospectId,
    projectId,
    clientName,
    clientCompany: (body.clientCompany as string | null) ?? prospect?.company ?? null,
    clientEmail: (body.clientEmail as string | null) ?? prospect?.email ?? null,
    clientAddress: (body.clientAddress as string | null) ?? null,
    issueDate,
    dueDate: (body.dueDate as string) || `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`,
    currency: db.user.currency,
    taxRate: (body.taxRate as number | undefined) ?? db.user.defaultTaxRate,
    discount: (body.discount as number | undefined) ?? 0,
    subtotal: 0,
    taxAmount: 0,
    total: 0,
    notes: (body.notes as string | null) ?? null,
    sentAt: null,
    paidAt: null,
    createdAt: iso(),
    updatedAt: iso(),
    items,
  }
  const err = retotal(r)
  if (err) {
    releaseTime(id)
    return error(400, err, 'Bad Request')
  }
  db.invoices.push(r)
  return json(invoiceDetail(r), 201)
})
on('GET', '/invoices/:id', ({ params }) => {
  const r = db.invoices.find((x) => x.id === params[0])
  return r ? json(invoiceDetail(r)) : error(404, 'Invoice not found')
})
on('PATCH', '/invoices/:id', ({ params, body }) => {
  const r = db.invoices.find((x) => x.id === params[0])
  if (!r) return error(404, 'Invoice not found')
  const target = (body.status as InvoiceStatus | undefined) ?? r.status
  const content = ['clientName', 'clientCompany', 'clientEmail', 'clientAddress', 'issueDate', 'taxRate', 'discount', 'items'].filter((k) => body[k] !== undefined)
  if (content.length && r.status !== 'draft' && target !== 'draft') return error(409, `Only draft invoices can be edited (${content.join(', ')}). Revert it to draft first.`, 'Conflict')
  const allowed: Record<InvoiceStatus, InvoiceStatus[]> = { draft: ['sent', 'paid'], sent: ['paid', 'draft'], paid: ['sent'] }
  if (target !== r.status && !allowed[r.status].includes(target)) return error(409, `Cannot move an invoice from ${r.status} to ${target}`, 'Conflict')
  const { items, status: _s, paidAt, ...fields } = body as { items?: LineBody[]; status?: InvoiceStatus; paidAt?: string } & Record<string, unknown>
  if (items) {
    const next: InvoiceItem[] = items.map((l) => {
      const existing = l.id ? r.items.find((x) => x.id === l.id) : undefined
      return { id: existing?.id ?? newId('li'), description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, amount: lineAmount(l.quantity, l.unitPrice), source: existing?.source ?? 'manual', minutes: existing?.minutes ?? null }
    })
    releaseTime(r.id, new Set(next.map((l) => l.id)))
    r.items = next
  }
  Object.assign(r, fields)
  if (target !== r.status) {
    if (target === 'sent' && !r.sentAt) r.sentAt = iso()
    r.paidAt = target === 'paid' ? (paidAt ?? iso()) : null
    if (target === 'paid' && !r.sentAt) r.sentAt = r.paidAt
    if (target === 'draft') r.sentAt = null
    r.status = target
  }
  if (r.dueDate < r.issueDate) return error(400, 'dueDate must be on or after issueDate', 'Bad Request')
  const err = retotal(r)
  if (err) return error(400, err, 'Bad Request')
  r.updatedAt = iso()
  return json(invoiceDetail(r))
})
on('DELETE', '/invoices/:id', ({ params }) => {
  const r = db.invoices.find((x) => x.id === params[0])
  if (!r) return error(404, 'Invoice not found')
  if (r.status !== 'draft') return error(409, 'Only draft invoices can be deleted. Revert it to draft first.', 'Conflict')
  releaseTime(r.id)
  db.invoices = db.invoices.filter((x) => x.id !== r.id)
  return ok()
})

// Dashboard & search
on('GET', '/dashboard', () => json(dashboard()))
on('GET', '/dashboard/next-actions', ({ query }) => json({ generatedAt: iso(), items: nextActions().slice(0, Number(query.get('limit') ?? 8)) }))
on('GET', '/search', ({ query }) => {
  const q = query.get('q') ?? ''
  return json({
    tasks: db.tasks.filter((t) => matchesQ(q, t.title, t.description)).slice(0, 5).map(viewTask),
    prospects: db.prospects.filter((p) => matchesQ(q, p.name, p.company, p.email)).slice(0, 5).map(viewProspect),
    projects: db.projects.filter((p) => matchesQ(q, p.name, p.description)).slice(0, 5).map(viewProject),
  })
})

// Knowledge
on('GET', '/knowledge', ({ query }) =>
  json(
    db.docs
      .filter((d) => (!query.get('kind') || d.kind === query.get('kind')) && (!query.get('prospectId') || d.prospectId === query.get('prospectId')) && (!query.get('projectId') || d.projectId === query.get('projectId')) && matchesQ(query.get('q'), d.title, d.content, d.tags.join(' ')))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(viewDocSummary),
  ),
)
on('POST', '/knowledge/upload', async ({ raw }) => {
  const form = raw.body as FormData
  const file = form.get('file') as File | null
  if (!file) return error(400, 'file is required')
  if (file.size > 2 * 1024 * 1024) return error(413, 'File too large (max 2 MB)')
  const d: DocRow = { id: newId('d'), title: file.name.replace(/\.[^.]+$/, ''), kind: (form.get('kind') as DocRow['kind']) || 'other', content: await file.text(), tags: [], prospectId: (form.get('prospectId') as string) || null, projectId: (form.get('projectId') as string) || null, createdAt: iso(), updatedAt: iso() }
  db.docs.push(d)
  return json(viewDoc(d), 201)
})
on('POST', '/knowledge', ({ body }) => {
  const d: DocRow = { id: newId('d'), title: String(body.title), kind: 'note', content: '', tags: [], prospectId: null, projectId: null, createdAt: iso(), updatedAt: iso(), ...(body as Partial<DocRow>) }
  db.docs.push(d)
  return json(viewDoc(d), 201)
})
on('GET', '/knowledge/:id', ({ params }) => {
  const d = db.docs.find((x) => x.id === params[0])
  return d ? json(viewDoc(d)) : error(404, 'Document not found')
})
on('PATCH', '/knowledge/:id', ({ params, body }) => {
  const d = db.docs.find((x) => x.id === params[0])
  if (!d) return error(404, 'Document not found')
  Object.assign(d, body, { updatedAt: iso() })
  return json(viewDoc(d))
})
on('DELETE', '/knowledge/:id', ({ params }) => {
  db.docs = db.docs.filter((d) => d.id !== params[0])
  return ok()
})

// AI
const aiOff = () => error(503, 'AI is not configured', 'AI_DISABLED')
/** Routes that call a model, and so answer 503 AI_DISABLED when AI is off, as the real backend does. Stored data (conversations,
 * feedback, usage, memories) and the knowledge base (RAG stats, search, reindex) keep working without a model. */
const MODEL_ROUTES = /^\/ai\/(chat|briefing|draft-email|proposals|insights\/prospect\/[^/]+|tasks\/[^/]+\/breakdown)$/
on('GET', '/ai/status', () => json(AI_ENABLED ? { enabled: true, providers: ['mock', 'mock-fallback'], primary: 'mock' } : { enabled: false, providers: [], primary: null }))
on('GET', '/ai/conversations', () => json([...db.conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))))
on('GET', '/ai/conversations/:id', ({ params }) => {
  const c = db.conversations.find((x) => x.id === params[0])
  return c ? json({ ...c, messages: db.messages.filter((m) => m.conversationId === c.id) }) : error(404, 'Conversation not found')
})
on('PATCH', '/ai/conversations/:id', ({ params, body }) => {
  const c = db.conversations.find((x) => x.id === params[0])
  if (!c) return error(404, 'Conversation not found')
  const title = String(body.title ?? '').trim()
  if (!title) return error(400, 'title should not be empty')
  Object.assign(c, { title: title.slice(0, 200), titleSource: 'user', updatedAt: iso() })
  return json(c)
})
on('PATCH', '/ai/messages/:id/feedback', ({ params, body }) => {
  const m = db.messages.find((x) => x.id === params[0] && x.role === 'assistant')
  if (!m) return error(404, 'Message not found')
  m.feedback = body.feedback === 'up' || body.feedback === 'down' ? body.feedback : null
  return json({ id: m.id, feedback: m.feedback })
})
on('GET', '/ai/usage', ({ query }) => {
  const days = Number(query.get('days') ?? 30)
  const from = Date.now() - days * DAY
  const rows = db.messages.filter((m) => m.role === 'assistant' && m.run && new Date(m.createdAt).getTime() >= from)
  const runs = rows.map((m) => m.run!)
  const lat = runs.map((r) => r.latencyMs).sort((a, b) => a - b)
  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0)
  const toolMap = new Map<string, { calls: number; errors: number; ms: number[] }>()
  for (const t of runs.flatMap((r) => r.tools)) {
    const e = toolMap.get(t.name) ?? { calls: 0, errors: 0, ms: [] }
    e.calls++
    if (!t.ok) e.errors++
    e.ms.push(t.ms)
    toolMap.set(t.name, e)
  }
  const byDay = Array.from({ length: days }, (_, i) => isoDate(i - days + 1)).map((date) => {
    const day = rows.filter((m) => m.createdAt.slice(0, 10) === date)
    return { date, runs: day.length, tokens: day.reduce((s, m) => s + m.run!.inputTokens + m.run!.outputTokens, 0) }
  })
  const searches = runs.reduce((s, r) => s + r.retrieval.searches, 0)
  const cacheHits = runs.reduce((s, r) => s + r.retrieval.cacheHits, 0)
  const ttft = runs.map((r) => r.firstTokenMs).filter((v): v is number => v !== null)
  return json({
    days,
    from: isoDate(-days + 1),
    runs: runs.length,
    conversations: new Set(rows.map((m) => m.conversationId)).size,
    inputTokens: runs.reduce((s, r) => s + r.inputTokens, 0),
    outputTokens: runs.reduce((s, r) => s + r.outputTokens, 0),
    cacheReadTokens: runs.reduce((s, r) => s + r.cacheReadTokens, 0),
    avgLatencyMs: avg(lat),
    p95LatencyMs: lat.length ? lat[Math.min(lat.length - 1, Math.ceil(lat.length * 0.95) - 1)] : 0,
    avgFirstTokenMs: ttft.length ? avg(ttft) : null,
    avgSteps: runs.length ? Math.round((runs.reduce((s, r) => s + r.steps, 0) / runs.length) * 10) / 10 : 0,
    errorRate: runs.length ? Math.round((runs.filter((r) => r.outcome === 'error').length / runs.length) * 100) : 0,
    toolCalls: [...toolMap.values()].reduce((s, t) => s + t.calls, 0),
    toolErrors: [...toolMap.values()].reduce((s, t) => s + t.errors, 0),
    feedback: { up: rows.filter((m) => m.feedback === 'up').length, down: rows.filter((m) => m.feedback === 'down').length },
    retrieval: { searches, cacheHits, cacheHitRate: searches ? Math.round((cacheHits / searches) * 100) : 0 },
    guardrails: { flagged: runs.reduce((s, r) => s + r.guardrails.flagged, 0), blocked: runs.reduce((s, r) => s + r.guardrails.blocked, 0) },
    memory: { used: runs.reduce((s, r) => s + r.memory.used, 0), saved: runs.reduce((s, r) => s + r.memory.saved, 0) },
    byProvider: [...new Set(runs.map((r) => r.provider ?? 'unknown'))].map((provider) => {
      const rs = runs.filter((r) => (r.provider ?? 'unknown') === provider)
      return { provider, runs: rs.length, inputTokens: rs.reduce((s, r) => s + r.inputTokens, 0), outputTokens: rs.reduce((s, r) => s + r.outputTokens, 0), avgLatencyMs: avg(rs.map((r) => r.latencyMs)) }
    }),
    topTools: [...toolMap.entries()].map(([name, t]) => ({ name, calls: t.calls, errors: t.errors, avgMs: avg(t.ms) })).sort((a, b) => b.calls - a.calls).slice(0, 8),
    byDay,
  })
})
on('GET', '/ai/memories', ({ query }) => {
  const q = (query.get('q') ?? '').toLowerCase()
  const cat = query.get('category')
  const list = db.memories
    .filter((m) => (!q || m.content.toLowerCase().includes(q)) && (!cat || m.category === cat))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt))
  return json(list)
})
on('POST', '/ai/memories', ({ body }) => {
  const content = String(body.content ?? '').replace(/\s+/g, ' ').trim()
  if (content.length < 3) return error(400, 'content must be longer than or equal to 3 characters')
  if (/password|\b\d{13,19}\b/i.test(content)) return error(400, 'Memories can’t store passwords, keys or card numbers.')
  const existing = db.memories.find((m) => m.content.toLowerCase() === content.toLowerCase())
  if (existing) {
    existing.updatedAt = iso()
    return json({ ...existing, created: false })
  }
  const m: Memory = { id: newId('mem'), content, category: (body.category as Memory['category']) ?? 'fact', source: body.source === 'agent' ? 'agent' : 'user', pinned: body.pinned === true, createdAt: iso(), updatedAt: iso() }
  db.memories.unshift(m)
  return json({ ...m, created: true }, 201)
})
on('PATCH', '/ai/memories/:id', ({ params, body }) => {
  const m = db.memories.find((x) => x.id === params[0])
  if (!m) return error(404, 'Memory not found')
  if (typeof body.content === 'string') m.content = body.content.trim()
  if (typeof body.category === 'string') m.category = body.category as Memory['category']
  if (typeof body.pinned === 'boolean') m.pinned = body.pinned
  m.updatedAt = iso()
  return json(m)
})
on('DELETE', '/ai/memories/:id', ({ params }) => {
  const before = db.memories.length
  db.memories = db.memories.filter((m) => m.id !== params[0])
  return before === db.memories.length ? error(404, 'Memory not found') : ok()
})
on('DELETE', '/ai/memories', () => {
  const deleted = db.memories.length
  db.memories = []
  return json({ ok: true, deleted })
})
on('DELETE', '/ai/conversations/:id', ({ params }) => {
  db.conversations = db.conversations.filter((c) => c.id !== params[0])
  db.messages = db.messages.filter((m) => m.conversationId !== params[0])
  return ok()
})
on('POST', '/ai/insights/prospect/:id', async ({ params }) => {
  await sleep(900)
  const p = db.prospects.find((x) => x.id === params[0])
  if (!p) return error(404, 'Prospect not found')
  const v = viewProspect(p)
  return json({
    summary: `${p.name}${p.company ? ` at ${p.company}` : ''} is in **${p.stage}** with an estimated ${db.user.currency} ${p.value.toLocaleString()} deal. ${p.notes ?? ''}`,
    score: v.score,
    nextSteps: ['Confirm decision timeline and who signs off', 'Send a concise recap of agreed scope', 'Schedule a follow-up within 3 days'],
    risks: p.lastContactedAt && Date.now() - new Date(p.lastContactedAt).getTime() > 7 * DAY ? ['No contact in over a week — momentum is fading'] : ['Budget not yet confirmed in writing'],
  })
})
on('POST', '/ai/briefing', async () => {
  await sleep(1100)
  const d = dashboard()
  const first = db.user.name.split(' ')[0]
  return json({
    greeting: `Good to see you, ${first}.`,
    summary: `You have ${d.tasks.dueToday} task${d.tasks.dueToday === 1 ? '' : 's'} due today and ${d.tasks.overdue} overdue. Your weighted pipeline sits at ${db.user.currency} ${d.prospects.weightedValue.toLocaleString()}.`,
    focus: [
      { title: 'Send revised SOW to Acme', reason: 'You promised it by Friday and the deal is in negotiation.', taskId: 't1' },
      { title: 'Nudge Nordlicht on proposal v2', reason: 'No reply in 9 days — risk of going cold.', prospectId: 'p2' },
      { title: 'Invoice Lattice milestone 2', reason: 'Overdue by a day; cash flow matters.', taskId: 't2' },
    ],
    warnings: d.tasks.overdue ? [`${d.tasks.overdue} task(s) overdue`] : [],
  })
})
on('POST', '/ai/tasks/:id/breakdown', async ({ params, body }) => {
  await sleep(900)
  const parent = db.tasks.find((t) => t.id === params[0])
  if (!parent) return error(404, 'Task not found')
  const subtasks = [
    { title: `Outline: ${parent.title}`, estimateMinutes: 20 },
    { title: 'Gather inputs and references', estimateMinutes: 30 },
    { title: 'Do the core work', estimateMinutes: 90 },
    { title: 'Review and polish', estimateMinutes: 25 },
  ]
  const created: Task[] = []
  if (body.create !== false) {
    for (const s of subtasks) {
      const t: TaskRow = { ...parent, id: newId('t'), title: s.title, description: null, status: 'todo', estimateMinutes: s.estimateMinutes, parentId: parent.id, tags: [], position: db.tasks.length, completedAt: null, dueDate: null, createdAt: iso(), updatedAt: iso() }
      db.tasks.push(t)
      created.push(viewTask(t))
    }
  }
  return json({ subtasks, created })
})
on('POST', '/ai/draft-email', async ({ body }) => {
  await sleep(900)
  const p = db.prospects.find((x) => x.id === body.prospectId)
  const first = p?.name.split(' ')[0] ?? 'there'
  const purpose = String(body.purpose)
  const subject = { follow_up: 'Following up', proposal: `Proposal for ${p?.company ?? 'your project'}`, intro: 'Quick introduction', thank_you: 'Thank you!', custom: 'Quick note' }[purpose] ?? 'Quick note'
  return json({ subject, body: `Hi ${first},\n\n${body.notes ? `${String(body.notes)}\n\n` : ''}I wanted to follow up on our last conversation and share next steps. Would a 20-minute call this week work?\n\nBest,\n${db.user.name.split(' ')[0]}` })
})
on('GET', '/ai/rag/stats', () => json({ chunks: corpus().length * 2, documents: corpus().length, lastSyncedAt: db.lastSyncedAt, embedder: 'mock-embed-384' }))
on('POST', '/ai/rag/search', async ({ body }) => {
  const t0 = performance.now()
  await sleep(350)
  const query = String(body.query ?? '')
  const results = retrieve(query, Number(body.k ?? 8), body.sourceTypes as string[] | undefined)
  return json({ query, rewrittenQueries: [query, `${query} notes`, `what did the client say about ${query}`], results, timingsMs: { rewrite: 82, bm25: 4, dense: 31, fusion: 1, rerank: 118, total: Math.round(performance.now() - t0) } })
})
on('POST', '/ai/rag/reindex', async () => {
  await sleep(1200)
  db.lastSyncedAt = iso()
  return json({ ok: true, documents: corpus().length })
})
on('POST', '/ai/chat', ({ body, raw }) => {
  const req = body as Parameters<typeof chatStream>[0]
  // Same rule as the API: the message is trimmed first and must be 1–8000 characters.
  if (typeof req.message === 'string') {
    const message = req.message.trim()
    if (!message || message.length > 8000) return error(400, 'message must be 1 to 8000 characters long (not counting surrounding spaces)')
    req.message = message
  }
  return new Response(chatStream(req, raw.signal), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
})

// Calendar (Round 3)
function calendarItems(from: string, to: string, types: Set<string>): CalendarItem[] {
  const t0 = today()
  const items: CalendarItem[] = []
  const inRange = (d: string | null | undefined): d is string => !!d && d >= from && d <= to
  if (types.has('task'))
    for (const t of db.tasks) {
      if (!inRange(t.dueDate)) continue
      const done = t.status === 'done'
      items.push({ id: `task:${t.id}`, type: 'task', entityId: t.id, title: t.title, date: t.dueDate, time: null, done, overdue: !done && t.dueDate < t0, subtitle: db.projects.find((p) => p.id === t.projectId)?.name ?? db.prospects.find((p) => p.id === t.prospectId)?.name ?? null, priority: t.priority, color: db.projects.find((p) => p.id === t.projectId)?.color ?? null, amount: null, recurrence: t.recurrence ? describeRecurrence(t.recurrence) : null, movable: true, href: `/tasks?task=${t.id}` })
    }
  if (types.has('follow_up'))
    for (const f of db.followUps) {
      const d = new Date(f.dueAt)
      const date = isoDate(Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / DAY))
      if (!inRange(date)) continue
      items.push({ id: `follow_up:${f.id}`, type: 'follow_up', entityId: f.id, title: f.title, date, time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, done: f.done, overdue: !f.done && d.getTime() < Date.now(), subtitle: db.prospects.find((p) => p.id === f.prospectId)?.name ?? null, priority: null, color: null, amount: null, recurrence: null, movable: true, href: `/prospects/${f.prospectId}` })
    }
  if (types.has('invoice'))
    for (const r of db.invoices) {
      const inv = viewInvoice(r)
      if (!inRange(inv.dueDate)) continue
      items.push({ id: `invoice:${inv.id}`, type: 'invoice', entityId: inv.id, title: `${inv.number} due`, date: inv.dueDate, time: null, done: inv.status === 'paid', overdue: inv.status === 'overdue', subtitle: inv.clientCompany ?? inv.clientName, priority: null, color: null, amount: inv.amountDue, recurrence: null, movable: inv.status !== 'paid', href: `/invoices/${inv.id}` })
    }
  if (types.has('project'))
    for (const p of db.projects) {
      if (p.status === 'cancelled' || !inRange(p.dueDate)) continue
      const done = p.status === 'completed'
      items.push({ id: `project:${p.id}`, type: 'project', entityId: p.id, title: `${p.name} deadline`, date: p.dueDate, time: null, done, overdue: !done && p.dueDate < t0, subtitle: db.prospects.find((x) => x.id === p.prospectId)?.name ?? null, priority: null, color: p.color, amount: null, recurrence: null, movable: true, href: `/projects/${p.id}` })
    }
  return items.sort((a, b) => a.date.localeCompare(b.date) || Number(a.done) - Number(b.done) || (a.time ?? '').localeCompare(b.time ?? '') || a.title.localeCompare(b.title))
}
on('GET', '/calendar', ({ query }) => {
  const from = query.get('from') ?? today()
  const to = query.get('to') ?? from
  if (to < from) return error(400, '`to` must be on or after `from`')
  const types = new Set(query.get('types')?.split(',').filter(Boolean) ?? ['task', 'follow_up', 'invoice', 'project'])
  return json({ from, to, today: today(), items: calendarItems(from, to, types) })
})
on('POST', '/calendar/reschedule', ({ body }) => {
  const { type, id, date } = body as { type: CalendarItem['type']; id: string; date: string }
  if (type === 'task') {
    const t = db.tasks.find((x) => x.id === id)
    if (!t) return error(404, 'Task not found')
    applyTaskPatch(t, { dueDate: date })
  } else if (type === 'follow_up') {
    const f = db.followUps.find((x) => x.id === id)
    if (!f) return error(404, 'Follow-up not found')
    const old = new Date(f.dueAt)
    const [y, m, d] = date.split('-').map(Number)
    f.dueAt = new Date(y, m - 1, d, old.getHours(), old.getMinutes()).toISOString()
  } else if (type === 'invoice') {
    const r = db.invoices.find((x) => x.id === id)
    if (!r) return error(404, 'Invoice not found')
    if (r.status === 'paid') return error(409, 'This invoice is paid; its due date can’t change.', 'Conflict')
    r.dueDate = date
    r.updatedAt = iso()
  } else {
    const p = db.projects.find((x) => x.id === id)
    if (!p) return error(404, 'Project not found')
    p.dueDate = date
    p.updatedAt = iso()
  }
  const item = calendarItems(date, date, new Set([type])).find((i) => i.entityId === id)
  return item ? json(item) : error(404, 'Item not found')
})

// Notifications (Round 3)
function notificationFeed(): NotificationFeed {
  const t0 = today()
  const midnight = (d: string) => {
    const [y, m, day] = d.split('-').map(Number)
    return new Date(y, m - 1, day).toISOString()
  }
  const items: Omit<AppNotification, 'read'>[] = []
  for (const t of db.tasks) {
    if (t.parentId || t.status === 'done' || !t.dueDate || t.dueDate > t0) continue
    const where = db.projects.find((p) => p.id === t.projectId)?.name
    const overdue = t.dueDate < t0
    items.push({ id: `${overdue ? 'task_overdue' : 'task_due'}:${t.id}:${t.dueDate}`, kind: overdue ? 'task_overdue' : 'task_due', severity: overdue ? 'danger' : 'warning', title: `${overdue ? 'Overdue' : 'Due today'}: ${t.title}`, body: overdue ? `Was due ${t.dueDate}${where ? ` · ${where}` : ''}` : `Task${where ? ` · ${where}` : ''}`, at: midnight(overdue ? t.dueDate : t0), href: `/tasks?task=${t.id}`, entity: { type: 'task', id: t.id } })
  }
  const endOfToday = new Date(new Date().setHours(24, 0, 0, 0)).toISOString()
  for (const f of db.followUps) {
    if (f.done || f.dueAt >= endOfToday) continue
    const overdue = new Date(f.dueAt).getTime() < Date.now()
    const name = db.prospects.find((p) => p.id === f.prospectId)?.name ?? 'Unknown'
    items.push({ id: `${overdue ? 'follow_up_overdue' : 'follow_up_due'}:${f.id}:${f.dueAt.slice(0, 16)}`, kind: overdue ? 'follow_up_overdue' : 'follow_up_due', severity: overdue ? 'danger' : 'info', title: `${overdue ? 'Follow-up overdue' : 'Follow up today'}: ${name}`, body: f.title, at: overdue ? f.dueAt : midnight(t0), href: `/prospects/${f.prospectId}`, entity: { type: 'follow_up', id: f.id } })
  }
  for (const r of db.invoices) {
    const inv = viewInvoice(r)
    if (inv.daysOverdue <= 0 || inv.status !== 'overdue') continue
    items.push({ id: `invoice_overdue:${inv.id}:${inv.dueDate}`, kind: 'invoice_overdue', severity: 'danger', title: `${inv.number} is overdue`, body: `$${Math.round(inv.amountDue).toLocaleString('en-US')} from ${inv.clientName}, ${inv.daysOverdue} day${inv.daysOverdue === 1 ? '' : 's'} late`, at: midnight(inv.dueDate), href: `/invoices/${inv.id}`, entity: { type: 'invoice', id: inv.id } })
  }
  const rank = { danger: 0, warning: 1, info: 2 }
  items.sort((a, b) => rank[a.severity] - rank[b.severity] || b.at.localeCompare(a.at))
  const read = new Set(db.readNotifications)
  const all = items.slice(0, 60).map((n) => ({ ...n, read: read.has(n.id) }))
  const ordered = [...all.filter((n) => !n.read), ...all.filter((n) => n.read)]
  return { generatedAt: iso(), unread: ordered.filter((n) => !n.read).length, items: ordered }
}
on('GET', '/notifications', () => json(notificationFeed()))
on('POST', '/notifications/read', ({ body }) => {
  if (!body.all && !(body.ids as string[] | undefined)?.length) return error(400, 'Pass `ids` or `all: true`')
  const ids = body.all ? notificationFeed().items.map((n) => n.id) : (body.ids as string[])
  db.readNotifications = [...new Set([...db.readNotifications, ...ids])]
  return json(notificationFeed())
})
on('POST', '/notifications/unread', ({ body }) => {
  const ids = new Set(body.ids as string[])
  db.readNotifications = db.readNotifications.filter((id) => !ids.has(id))
  return json(notificationFeed())
})

// Saved views (Round 3)
on('GET', '/views', ({ query }) => json(db.views.filter((v) => !query.get('scope') || v.scope === query.get('scope')).sort((a, b) => a.position - b.position)))
on('POST', '/views', ({ body }) => {
  const scope = body.scope as SavedView['scope']
  const name = String(body.name ?? '').trim()
  if (!name) return error(400, 'Give the view a name')
  if (db.views.some((v) => v.scope === scope && v.name.toLowerCase() === name.toLowerCase())) return error(409, `You already have a view called “${name}”.`, 'Conflict')
  const v: SavedView = { id: newId('v'), scope, name, filters: (body.filters as Record<string, string>) ?? {}, position: db.views.filter((x) => x.scope === scope).length, createdAt: iso(), updatedAt: iso() }
  db.views.push(v)
  return json(v, 201)
})
on('PATCH', '/views/:id', ({ params, body }) => {
  const v = db.views.find((x) => x.id === params[0])
  if (!v) return error(404, 'View not found')
  Object.assign(v, body, { updatedAt: iso() })
  return json(v)
})
on('DELETE', '/views/:id', ({ params }) => {
  db.views = db.views.filter((v) => v.id !== params[0])
  return ok()
})

const PUBLIC = new Set(['/health', '/auth/login', '/auth/register', '/auth/demo'])

// Import / export
const MOCK_EXPORT_HEADERS = {
  prospects: ['Name', 'Company', 'Email', 'Phone', 'Website', 'Source', 'Stage', 'Value', 'Probability', 'Expected close date', 'Tags', 'Lead score', 'Last contacted', 'Lost reason', 'Notes', 'Created'],
  tasks: ['Title', 'Status', 'Priority', 'Due date', 'Estimate (min)', 'Project', 'Prospect', 'Tags', 'Repeats', 'Tracked (min)', 'Completed at', 'Created', 'Description'],
}
on('GET', '/export/:entity', ({ params }) => {
  const entity = params[0]
  // Same columns, in the same order, as backend/src/import-export/import-export.service.ts (exportProspects / exportTasks).
  const day = (v: string | null | undefined) => (v ? v.slice(0, 10) : '')
  const rows =
    entity === 'prospects'
      ? [
          MOCK_EXPORT_HEADERS.prospects,
          ...db.prospects.map(viewProspect).map((p) => [
            p.name, p.company, p.email, p.phone, p.website, p.source, p.stage, p.value, p.probability, p.expectedCloseDate, p.tags, p.score, day(p.lastContactedAt), p.lostReason, p.notes, day(p.createdAt),
          ]),
        ]
      : entity === 'tasks'
        ? [
            MOCK_EXPORT_HEADERS.tasks,
            ...db.tasks.filter((t) => !t.parentId).map(viewTask).map((t) => [
              t.title, t.status, t.priority, t.dueDate, t.estimateMinutes, t.projectName, t.prospectName, t.tags, t.recurrenceLabel, t.trackedMinutes, day(t.completedAt), day(t.createdAt), t.description,
            ]),
          ]
        : null
  if (!rows) return error(400, 'Unknown export')
  const body = '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${entity}-${today()}.csv"` } })
})
on('POST', '/import/:entity/preview', ({ params, body }) => {
  const entity = params[0]
  if (entity !== 'prospects' && entity !== 'tasks') return error(400, 'Unknown import')
  const { preview } = analyseImport(entity, String(body.csv ?? ''), body.mapping as Record<string, string> | undefined)
  if (!preview.headers.length) return error(400, 'The file is empty')
  return json(preview)
})
on('POST', '/import/:entity', ({ params, body }) => {
  const entity = params[0]
  if (entity !== 'prospects' && entity !== 'tasks') return error(400, 'Unknown import')
  const { rows } = analyseImport(entity, String(body.csv ?? ''), body.mapping as Record<string, string> | undefined)
  const mode = (body.duplicates as string) ?? 'skip'
  let created = 0
  let updated = 0
  let skipped = 0
  for (const r of rows) {
    if (r.status === 'invalid') continue
    if (entity === 'tasks') {
      // Keep the status and priority the user mapped, as the real import does (they used to be dropped here).
      const status = (TASK_STATUSES as readonly string[]).includes(String(r.data.status ?? '').toLowerCase()) ? (String(r.data.status).toLowerCase() as TaskRow['status']) : 'todo'
      const priority = (TASK_PRIORITIES as readonly string[]).includes(String(r.data.priority ?? '').toLowerCase()) ? (String(r.data.priority).toLowerCase() as TaskRow['priority']) : 'medium'
      db.tasks.push({ id: newId('t'), title: String(r.data.title), description: null, status, priority, dueDate: (r.data.dueDate as string) ?? null, estimateMinutes: null, projectId: null, prospectId: null, parentId: null, tags: [], position: db.tasks.length, completedAt: status === 'done' ? iso() : null, createdAt: iso(), updatedAt: iso() })
      created++
      continue
    }
    const existing = r.duplicateOf?.id ? db.prospects.find((p) => p.id === r.duplicateOf!.id) : undefined
    if (existing && mode === 'skip') {
      skipped++
      continue
    }
    if (existing && mode === 'update') {
      Object.assign(existing, r.data, { updatedAt: iso() })
      updated++
      continue
    }
    db.prospects.push({ id: newId('p'), name: String(r.data.name), company: null, email: null, phone: null, website: null, source: 'other', stage: 'lead', value: 0, probability: 10, tags: [], notes: null, lastContactedAt: null, lostReason: null, position: db.prospects.length, createdAt: iso(), updatedAt: iso(), ...(r.data as Partial<ProspectRow>) })
    created++
  }
  return json({ entity, created, updated, skipped, invalid: rows.filter((r) => r.status === 'invalid').length, errors: rows.filter((r) => r.status === 'invalid').map((r) => ({ row: r.row, message: r.errors.join('; ') })) })
})

// Templates
const TEMPLATE_VARS = [
  { name: 'prospect.name', description: 'Full name', example: 'Sarah Chen' },
  { name: 'prospect.firstName', description: 'First name', example: 'Sarah' },
  { name: 'prospect.company', description: 'Company', example: 'Acme Analytics' },
  { name: 'prospect.value', description: 'Deal value (formatted)', example: '$18,000' },
  { name: 'me.name', description: 'Your name', example: 'Alex Rivera' },
  { name: 'me.firstName', description: 'Your first name', example: 'Alex' },
  { name: 'today', description: "Today's date", example: 'December 16, 2026' },
]
const varsIn = (text: string) => [...new Set([...text.matchAll(/\{\{\s*([a-zA-Z][\w.]*)/g)].map((m) => m[1]))]
on('GET', '/templates', () =>
  json({
    variables: TEMPLATE_VARS,
    templates: db.docs.filter((d) => d.kind === 'template').map((d) => ({ id: d.id, title: d.title, tags: d.tags, excerpt: d.content.replace(/\s+/g, ' ').slice(0, 160), variables: varsIn(d.content), hasSubject: /^subject:/im.test(d.content), updatedAt: d.updatedAt })),
  }),
)
on('POST', '/templates/render', ({ body }) => {
  const doc = body.templateId ? db.docs.find((d) => d.id === body.templateId && d.kind === 'template') : undefined
  if (body.templateId && !doc) return error(404, 'Template not found')
  const content = doc?.content ?? String(body.content ?? '')
  const p = body.prospectId ? db.prospects.find((x) => x.id === body.prospectId) : undefined
  if (body.prospectId && !p) return error(404, 'Prospect not found')
  const values: Record<string, string | null> = {
    'prospect.name': p?.name ?? null,
    'prospect.firstName': p?.name.split(' ')[0] ?? null,
    'prospect.company': p?.company ?? null,
    'prospect.value': p ? `$${p.value.toLocaleString('en-US')}` : null,
    name: p?.name.split(' ')[0] ?? null,
    'me.name': db.user.name,
    'me.firstName': db.user.name.split(' ')[0],
    today: new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
  }
  const missing: string[] = []
  const text = content.replace(/\{\{\s*([a-zA-Z][\w.]*)\s*(?:\|\s*"([^"]*)")?\s*\}\}/g, (_m, name: string, fallback?: string) => {
    const v = values[name]
    if (v) return v
    if (fallback !== undefined) return fallback
    missing.push(name)
    return `[${name}]`
  })
  const m = /^subject:\s*(.+)\n+/i.exec(text)
  return json({ templateId: doc?.id ?? null, title: doc?.title ?? null, prospectId: p?.id ?? null, subject: m ? m[1].trim() : null, body: m ? text.slice(m[0].length) : text, variables: varsIn(content).map((n) => ({ name: n, value: values[n] ?? null, missing: !values[n] })), missing: [...new Set(missing)], unknown: [] })
})

on('POST', '/ai/proposals', async ({ body }) => {
  await sleep(1200)
  const p = db.prospects.find((x) => x.id === body.prospectId)
  if (!p) return error(404, 'Prospect not found')
  const items = [
    { description: 'Discovery & strategy workshop', amount: 1500, hours: null },
    { description: 'Design & build', amount: Math.max(2000, Math.round(p.value * 0.7)), hours: null },
    { description: 'Launch support', amount: 950, hours: 10 },
  ]
  const total = items.reduce((n, i) => n + i.amount, 0)
  const title = `${p.company ?? p.name} · project proposal`
  const markdown = `# ${title}\n\nA phased plan to deliver ${body.brief ? String(body.brief) : 'the project'} with clear milestones [1].\n\n## Approach\n\nDiscovery, design sprints and a guided launch, the same structure as past fixed-scope work [2].\n\n## Investment\n\n| Item | Amount |\n|---|---:|\n${items.map((i) => `| ${i.description} | $${i.amount.toLocaleString('en-US')} |`).join('\n')}\n| **Total** | **$${total.toLocaleString('en-US')}** |\n\n## Next step\n\nReply to book a kickoff call.\n`
  return json({
    title,
    summary: 'A phased plan with clear milestones [1].',
    markdown,
    sections: [{ heading: 'Approach', body: 'Discovery, design sprints and a guided launch [2].' }],
    pricing: { items, total, currency: 'USD' },
    timelineWeeks: 6,
    assumptions: ['Two rounds of revisions per milestone'],
    nextStep: 'Reply to book a kickoff call.',
    sources: [
      { ref: 1, title: 'Rate card 2026', source: 'doc/template', date: null },
      { ref: 2, title: 'Acme discovery call notes', source: 'doc/meeting', date: null },
    ],
    warnings: Math.abs(total - p.value) / Math.max(1, p.value) > 0.25 ? [`The total ($${total.toLocaleString('en-US')}) differs from the deal value on record ($${p.value.toLocaleString('en-US')}).`] : [],
  })
})

export async function mockFetch(input: string, init: RequestInit): Promise<Response> {
  const url = new URL(input, window.location.origin)
  const path = url.pathname.replace(/^.*?\/api/, '') || '/'
  const method = (init.method ?? 'GET').toUpperCase()
  if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  await sleep(method === 'GET' ? 120 + Math.random() * 180 : 160)

  const headers = new Headers(init.headers)
  if (!PUBLIC.has(path) && headers.get('Authorization') !== `Bearer ${TOKEN}`) return error(401, 'Unauthorized')
  if (!AI_ENABLED && method === 'POST' && MODEL_ROUTES.test(path)) return aiOff()

  for (const [m, re, handler] of routes) {
    if (m !== method) continue
    const match = re.exec(path)
    if (!match) continue
    let body: Record<string, unknown> = {}
    if (typeof init.body === 'string' && init.body) body = JSON.parse(init.body) as Record<string, unknown>
    const res = await handler({ params: match.slice(1).map(decodeURIComponent), query: url.searchParams, body, raw: init })
    if (method !== 'GET' && path !== '/ai/chat') save()
    return res
  }
  return error(404, `No mock for ${method} ${path}`)
}
