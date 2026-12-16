// Dev-only fixture data for VITE_MOCK=true. Never imported by production code paths.
import type {
  Activity,
  Conversation,
  ChatMessage,
  FollowUp,
  InvoiceItem,
  InvoiceStatus,
  Invoice,
  KnowledgeDoc,
  Memory,
  Project,
  Prospect,
  SavedView,
  Task,
  TaskRecurrence,
  TimeEntry,
  User,
} from '@/types'

const DAY = 86_400_000

export const DEMO_BILLING = {
  businessName: 'Rivera Digital Studio',
  businessAddress: '221 Market Street, Suite 400\nSan Francisco, CA 94105\nUnited States',
  taxId: null,
  paymentInstructions: 'Bank transfer to Rivera Digital Studio\nIBAN on request · Please quote the invoice number',
  defaultTaxRate: 0,
  paymentTermsDays: 14,
  monthlyIncomeGoal: 12000,
} satisfies Partial<User>
const now = () => Date.now()
/** Days from today to the next Friday (today when it is Friday). */
const fridayOffset = () => (5 - new Date(now()).getDay() + 7) % 7
export const iso = (offsetMs = 0) => new Date(now() + offsetMs).toISOString()
export const isoDate = (offsetDays = 0) => {
  const d = new Date(now() + offsetDays * DAY)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const at = (offsetDays: number, hour: number, minute = 0) => {
  const d = new Date(now() + offsetDays * DAY)
  d.setHours(hour, minute, 0, 0)
  return d.toISOString()
}

export type TaskRow = Omit<Task, 'projectName' | 'prospectName' | 'subtaskCount' | 'subtaskDoneCount' | 'trackedMinutes' | 'recurrence' | 'recurrenceLabel' | 'nextOccurrence'> & {
  recurrence?: TaskRecurrence | null
  nextOccurrenceId?: string | null
}
export type ProspectRow = Omit<Prospect, 'score' | 'nextFollowUpAt' | 'openTaskCount' | 'daysInStage' | 'stale' | 'expectedCloseDate' | 'stageChangedAt'> & {
  expectedCloseDate?: string | null
  stageChangedAt?: string
}
export type ProjectRow = Omit<Project, 'prospectName' | 'taskCount' | 'doneTaskCount' | 'trackedMinutes' | 'billableMinutes'>
export type TimeRow = Omit<TimeEntry, 'taskTitle' | 'projectName' | 'minutes' | 'invoiceNumber'> & { invoiceItemId?: string | null }
export type InvoiceRow = Omit<Invoice, 'status' | 'projectName' | 'amountDue' | 'daysOverdue' | 'itemCount' | 'billedMinutes'> & { status: InvoiceStatus; items: InvoiceItem[] }
export type FollowUpRow = Omit<FollowUp, 'prospectName'>
export type DocRow = Omit<KnowledgeDoc, 'prospectName' | 'projectName' | 'wordCount'>

export interface MockDb {
  user: User
  tasks: TaskRow[]
  prospects: ProspectRow[]
  activities: Activity[]
  followUps: FollowUpRow[]
  projects: ProjectRow[]
  time: TimeRow[]
  docs: DocRow[]
  invoices: InvoiceRow[]
  conversations: Conversation[]
  messages: ChatMessage[]
  memories: Memory[]
  views: SavedView[]
  /** Notification ids the user has read. */
  readNotifications: string[]
  /** Round 5: when the getting-started checklist was hidden. */
  onboardingDismissedAt?: string | null
  lastSyncedAt: string
}

export function seed(): MockDb {
  const created = iso(-60 * DAY)
  const user: User = {
    id: 'u1',
    name: 'Alex Rivera',
    email: 'demo@freelancepilot.app',
    hourlyRate: 95,
    currency: 'USD',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    ...DEMO_BILLING,
    createdAt: created,
  }

  const p = (id: string, name: string, company: string | null, stage: Prospect['stage'], value: number, probability: number, source: Prospect['source'], extra: Partial<ProspectRow> = {}): ProspectRow => ({
    id, name, company, email: `${name.split(' ')[0].toLowerCase()}@${(company ?? 'mail').toLowerCase().replace(/[^a-z]/g, '')}.com`, phone: null, website: company ? `https://${company.toLowerCase().replace(/[^a-z]/g, '')}.com` : null,
    source, stage, value, probability, tags: [], notes: null, lastContactedAt: null, lostReason: null, position: 0, createdAt: created, updatedAt: created, ...extra,
  })
  const prospects: ProspectRow[] = [
    p('p1', 'Maya Chen', 'Acme Corp', 'negotiation', 18000, 75, 'referral', { tags: ['saas', 'redesign'], notes: 'Wants the dashboard redesign shipped before their Q1 board meeting. Budget approved; legal reviewing the MSA.', lastContactedAt: iso(-2 * DAY), position: 0, expectedCloseDate: isoDate(9) }),
    p('p2', 'Jonas Weber', 'Nordlicht GmbH', 'proposal', 12500, 50, 'linkedin', { tags: ['ecommerce'], notes: 'Shopify headless migration. Sent proposal v2 with phased pricing.', lastContactedAt: iso(-12 * DAY), position: 0, expectedCloseDate: isoDate(-3) }),
    p('p3', 'Priya Natarajan', 'Bloom Health', 'qualified', 22000, 30, 'website', { tags: ['healthcare', 'mobile'], notes: 'React Native app for patient check-ins. HIPAA questions pending.', lastContactedAt: iso(-4 * DAY), position: 0, expectedCloseDate: isoDate(40) }),
    p('p4', 'Sam Okafor', 'Fieldnote', 'contacted', 6000, 20, 'cold_outreach', { tags: ['marketing-site'], lastContactedAt: iso(-16 * DAY), position: 0 }),
    p('p5', 'Lucía Romero', 'Studio Pez', 'lead', 4500, 10, 'upwork', { tags: ['branding'], position: 0 }),
    p('p6', 'Tom Becker', 'Lattice Labs', 'won', 15000, 100, 'referral', { tags: ['saas'], lastContactedAt: iso(-20 * DAY), position: 0 }),
    p('p7', 'Hana Sato', 'Kumo Analytics', 'lost', 9000, 0, 'linkedin', { lostReason: 'Went with an in-house team', position: 0 }),
    p('p8', 'Diego Alvarez', 'Ruta Logistics', 'lead', 8000, 10, 'referral', { tags: ['dashboard'], position: 1 }),
    p('p9', 'Grace Kim', 'Northwind', 'proposal', 9500, 50, 'website', { lastContactedAt: iso(-3 * DAY), position: 1, expectedCloseDate: isoDate(20) }),
    p('p10', 'Maya Chen', 'Acme Corporation', 'lead', 0, 10, 'website', { email: 'MAYA@acmecorp.com', position: 2 }),
  ]

  const projects: ProjectRow[] = [
    { id: 'pr1', name: 'Lattice dashboard v2', description: 'Analytics dashboard rebuild with new design system.', status: 'active', prospectId: 'p6', budget: 15000, hourlyRate: 110, color: '#6366f1', startDate: isoDate(-25), dueDate: isoDate(21), createdAt: created, updatedAt: created },
    { id: 'pr2', name: 'Acme discovery sprint', description: 'Two-week discovery and prototype.', status: 'planning', prospectId: 'p1', budget: 4000, hourlyRate: null, color: '#a855f7', startDate: isoDate(3), dueDate: isoDate(17), createdAt: created, updatedAt: created },
    { id: 'pr3', name: 'Portfolio refresh', description: 'Own site: case studies and new pricing page.', status: 'on_hold', prospectId: null, budget: null, hourlyRate: null, color: '#14b8a6', startDate: null, dueDate: null, createdAt: created, updatedAt: created },
  ]

  let pos = 0
  const t = (id: string, title: string, status: Task['status'], priority: Task['priority'], dueOffset: number | null, extra: Partial<TaskRow> = {}): TaskRow => ({
    id, title, description: null, status, priority, dueDate: dueOffset === null ? null : isoDate(dueOffset), estimateMinutes: null, projectId: null, prospectId: null, parentId: null, tags: [], position: pos++,
    completedAt: status === 'done' ? iso(-DAY) : null, createdAt: created, updatedAt: created, ...extra,
  })
  const tasks: TaskRow[] = [
    t('t1', 'Send revised SOW to Acme', 'todo', 'urgent', 0, { prospectId: 'p1', tags: ['sales'], estimateMinutes: 45, description: 'Include the phased timeline and updated payment terms (40/40/20).' }),
    t('t2', 'Invoice Lattice for milestone 2', 'todo', 'high', -1, { projectId: 'pr1', tags: ['billing'], estimateMinutes: 20 }),
    t('t3', 'Build chart components', 'in_progress', 'high', 2, { projectId: 'pr1', tags: ['dev'], estimateMinutes: 480 }),
    t('t4', 'Design token audit', 'review', 'medium', 1, { projectId: 'pr1', tags: ['design'] }),
    t('t5', 'Follow up with Nordlicht on proposal', 'todo', 'medium', 0, { prospectId: 'p2', tags: ['sales'] }),
    t('t6', 'Write Bloom Health HIPAA FAQ', 'todo', 'medium', 4, { prospectId: 'p3' }),
    t('t7', 'Update portfolio case study', 'todo', 'low', 10, { projectId: 'pr3', tags: ['marketing'] }),
    t('t8', 'Set up staging environment', 'done', 'medium', -3, { projectId: 'pr1', tags: ['dev'] }),
    t('t9', 'Quarterly tax estimate', 'todo', 'high', 6, { tags: ['admin'] }),
    t('t10', 'Prepare Acme kickoff agenda', 'todo', 'medium', 5, { projectId: 'pr2', prospectId: 'p1' }),
    t('t3a', 'Line chart', 'done', 'medium', null, { parentId: 't3', projectId: 'pr1' }),
    t('t3b', 'Bar chart with stacking', 'in_progress', 'medium', null, { parentId: 't3', projectId: 'pr1' }),
    t('t3c', 'Tooltip + legend', 'todo', 'medium', null, { parentId: 't3', projectId: 'pr1' }),
    t('t11', 'Weekly review: plan next week', 'todo', 'medium', fridayOffset(), { tags: ['admin', 'routine'], estimateMinutes: 30, recurrence: { freq: 'weekly', interval: 1, weekdays: [5], monthDay: null, until: null } }),
    t('t12', 'Log yesterday’s time', 'todo', 'low', 0, { tags: ['routine'], estimateMinutes: 10, recurrence: { freq: 'weekly', interval: 1, weekdays: [1, 2, 3, 4, 5], monthDay: null, until: null } }),
  ]

  const a = (id: string, prospectId: string, type: Activity['type'], content: string, daysAgo: number): Activity => ({ id, prospectId, type, content, occurredAt: iso(-daysAgo * DAY), createdAt: iso(-daysAgo * DAY) })
  const activities: Activity[] = [
    a('a1', 'p1', 'call', 'Call with Maya: confirmed scope for dashboard redesign. I promised to send the revised SOW with a phased timeline by Friday.', 2),
    a('a2', 'p1', 'stage_change', 'Stage changed from proposal to negotiation', 5),
    a('a3', 'p1', 'proposal', 'Sent proposal: 3 phases, $18k total, 8 weeks.', 8),
    a('a4', 'p2', 'email', 'Sent proposal v2 with phased pricing; Jonas said he will review with the CTO.', 9),
    a('a5', 'p3', 'meeting', 'Discovery meeting. They need HIPAA-compliant hosting; asked for case studies in healthcare.', 4),
    a('a6', 'p4', 'email', 'Cold intro email about their marketing site performance.', 16),
    a('a7', 'p6', 'stage_change', 'Stage changed from negotiation to won', 20),
    a('a8', 'p9', 'proposal', 'Sent proposal for Northwind customer portal.', 3),
  ]

  const f = (id: string, prospectId: string, title: string, channel: FollowUp['channel'], dueAt: string, done = false): FollowUpRow => ({ id, prospectId, title, channel, dueAt, done, completedAt: done ? iso(-DAY) : null, createdAt: created })
  const followUps: FollowUpRow[] = [
    f('f1', 'p2', 'Check in on proposal v2', 'email', at(-2, 10)),
    f('f2', 'p1', 'Confirm MSA redlines with legal', 'call', at(0, 15, 30)),
    f('f3', 'p3', 'Send healthcare case study', 'email', at(1, 9)),
    f('f4', 'p4', 'Second touch — share audit', 'linkedin', at(3, 11)),
    f('f5', 'p9', 'Walk through proposal', 'meeting', at(6, 14)),
    f('f6', 'p6', 'Ask for testimonial', 'email', at(-5, 10), true),
  ]

  const time: TimeRow[] = []
  let ti = 0
  for (let d = 6; d >= 0; d--) {
    const sessions = d % 3 === 0 ? 1 : 2
    for (let s = 0; s < sessions; s++) {
      const start = new Date(at(-d, 9 + s * 4))
      const mins = 60 + ((d * 37 + s * 23) % 150)
      time.push({ id: `te${ti++}`, description: s ? 'Client call + notes' : 'Chart components', taskId: s ? null : 't3', projectId: 'pr1', startedAt: start.toISOString(), endedAt: new Date(start.getTime() + mins * 60_000).toISOString(), billable: d % 4 !== 1, invoiceId: null, createdAt: start.toISOString() })
    }
  }

  const docs: DocRow[] = [
    { id: 'd1', title: 'Rate card 2026', kind: 'template', content: '# Rate card\n\n| Service | Rate |\n|---|---|\n| Product design | $95/h |\n| Frontend development | $110/h |\n| Discovery sprint (2 weeks) | $4,000 fixed |\n\nRetainers get 10% off. Payment terms: 40/40/20 for fixed-scope projects.', tags: ['pricing'], prospectId: null, projectId: null, createdAt: iso(-30 * DAY), updatedAt: iso(-10 * DAY) },
    { id: 'd2', title: 'Acme — call notes', kind: 'meeting', content: '## Call with Maya (Acme)\n\n- Board meeting in Q1; redesign must ship before.\n- **Promised:** revised SOW with phased timeline by Friday.\n- Legal reviewing MSA; concern about IP clause.\n- Next: confirm redlines.', tags: ['acme'], prospectId: 'p1', projectId: null, createdAt: iso(-2 * DAY), updatedAt: iso(-2 * DAY) },
    { id: 'd3', title: 'Case study: Lattice analytics', kind: 'case_study', content: 'Rebuilt Lattice Labs analytics dashboard: 40% faster load, 3× more weekly active users of reports. Stack: React, TanStack Query, Recharts.', tags: ['saas', 'dashboard'], prospectId: 'p6', projectId: 'pr1', createdAt: iso(-15 * DAY), updatedAt: iso(-15 * DAY) },
    { id: 'd4', title: 'Follow-up email template', kind: 'template', content: 'Hi {{name}},\n\nJust checking in on the proposal I sent over. Happy to walk through any questions on a quick call this week.\n\nBest,\nAlex', tags: ['email'], prospectId: null, projectId: null, createdAt: iso(-40 * DAY), updatedAt: iso(-40 * DAY) },
  ]

  const conversations: Conversation[] = [{ id: 'c1', title: 'Plan my day', createdAt: iso(-DAY), updatedAt: iso(-DAY) }]
  const messages: ChatMessage[] = [
    { id: 'm1', conversationId: 'c1', role: 'user', content: 'Plan my day', events: [], createdAt: iso(-DAY) },
    {
      id: 'm2', conversationId: 'c1', role: 'assistant', createdAt: iso(-DAY + 5000),
      content: 'Here’s a focused plan:\n\n1. **Send the revised SOW to Acme** — you promised it by Friday [1].\n2. **Invoice Lattice** for milestone 2 (overdue).\n3. Block 3h for chart components.',
      events: [
        { type: 'start', provider: 'mock', model: 'mock-1' },
        { type: 'tool_call', id: 'tc1', name: 'get_dashboard', input: {} },
        { type: 'tool_result', id: 'tc1', name: 'get_dashboard', ok: true, summary: '3 tasks due today, 1 overdue' },
        { type: 'sources', items: [{ ref: 1, title: 'Acme — call notes', sourceType: 'doc', entityId: 'd2', snippet: 'Promised: revised SOW with phased timeline by Friday.', score: 0.91 }] },
        { type: 'done' },
      ],
    },
  ]

  // Invoices: two paid, one overdue, one sent, one draft (the draft bills nothing yet; this week's time stays unbilled).
  const inv = (id: string, number: string, status: InvoiceStatus, prospectId: string, projectId: string | null, issueOffset: number, terms: number, lines: [string, number, number][], extra: Partial<InvoiceRow> = {}): InvoiceRow => {
    const prospect = prospects.find((x) => x.id === prospectId)!
    const items: InvoiceItem[] = lines.map(([description, quantity, unitPrice], i) => ({ id: `${id}_l${i}`, description, quantity, unitPrice, amount: Math.round(quantity * unitPrice * 100) / 100, source: 'manual', minutes: null }))
    const subtotal = Math.round(items.reduce((s, l) => s + l.amount, 0) * 100) / 100
    const taxRate = extra.taxRate ?? 0
    const taxAmount = Math.round(subtotal * taxRate) / 100
    return {
      id, number, status, prospectId, projectId, clientName: prospect.name, clientCompany: prospect.company, clientEmail: prospect.email, clientAddress: null,
      issueDate: isoDate(issueOffset), dueDate: isoDate(issueOffset + terms), currency: 'USD', taxRate, discount: 0, subtotal, taxAmount, total: Math.round((subtotal + taxAmount) * 100) / 100, notes: 'Thank you for your business!',
      sentAt: status === 'draft' ? null : iso(issueOffset * DAY), paidAt: status === 'paid' ? iso((issueOffset + terms - 3) * DAY) : null, createdAt: iso(issueOffset * DAY), updatedAt: iso(issueOffset * DAY), items, ...extra,
    }
  }
  const year = new Date().getFullYear()
  const invoices: InvoiceRow[] = [
    inv('i1', `INV-${year}-0001`, 'paid', 'p6', 'pr1', -60, 14, [['Milestone 1: design system & audit', 1, 4500]]),
    inv('i2', `INV-${year}-0002`, 'paid', 'p6', 'pr1', -32, 14, [['Milestone 2: dashboard shell', 1, 3800], ['Extra QA round', 6, 110]]),
    inv('i3', `INV-${year}-0003`, 'sent', 'p1', 'pr2', -21, 14, [['Discovery sprint deposit (50%)', 1, 2000]]),
    inv('i4', `INV-${year}-0004`, 'sent', 'p6', 'pr1', -5, 14, [['Chart components', 12.5, 110], ['Client workshops', 4, 110]], { taxRate: 8.5 }),
    inv('i5', `INV-${year}-0005`, 'draft', 'p9', null, 0, 14, [['Customer portal: discovery workshop', 1, 1200]]),
  ]

  const memories: Memory[] = [
    { id: 'mem1', content: 'Keep client emails short and sign them “Alex”.', category: 'style', source: 'user', pinned: true, createdAt: iso(-20 * DAY), updatedAt: iso(-20 * DAY) },
    { id: 'mem2', content: 'Invoices go out on the 1st of each month, net 14.', category: 'preference', source: 'user', pinned: false, createdAt: iso(-18 * DAY), updatedAt: iso(-18 * DAY) },
    { id: 'mem3', content: 'Acme Corp needs a phased timeline in every proposal.', category: 'client', source: 'agent', pinned: false, createdAt: iso(-6 * DAY), updatedAt: iso(-6 * DAY) },
  ]

  const view = (id: string, scope: SavedView['scope'], name: string, filters: Record<string, string>, position: number): SavedView => ({ id, scope, name, filters, position, createdAt: created, updatedAt: created })
  const views: SavedView[] = [
    view('v1', 'tasks', 'Urgent this week', { priority: 'urgent', due: 'week' }, 0),
    view('v2', 'tasks', 'Sales follow-through', { tag: 'sales' }, 1),
    view('v3', 'tasks', 'Routines', { recurring: 'true' }, 2),
    view('v4', 'prospects', 'Upwork leads', { source: 'upwork' }, 0),
  ]

  return { user, tasks, prospects, activities, followUps, projects, time, docs, invoices, conversations, messages, memories, views, readNotifications: [], lastSyncedAt: iso(-3600_000) }
}
