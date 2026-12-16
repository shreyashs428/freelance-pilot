// Types mirroring docs/API_CONTRACT.md exactly. Keep in sync with the contract.

export type ID = string
/** ISO-8601 timestamp (UTC). */
export type Timestamp = string
/** Calendar date, `YYYY-MM-DD`. */
export type ISODate = string

// ── Enums ────────────────────────────────────────────────────────────────────
export const TASK_STATUSES = ['todo', 'in_progress', 'review', 'done'] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]

export const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const
export type TaskPriority = (typeof TASK_PRIORITIES)[number]

export const PROSPECT_STAGES = ['lead', 'contacted', 'qualified', 'proposal', 'negotiation', 'won', 'lost'] as const
export type ProspectStage = (typeof PROSPECT_STAGES)[number]

export const PROSPECT_SOURCES = ['referral', 'upwork', 'fiverr', 'linkedin', 'cold_outreach', 'website', 'other'] as const
export type ProspectSource = (typeof PROSPECT_SOURCES)[number]

export const ACTIVITY_TYPES = ['note', 'call', 'email', 'meeting', 'proposal', 'stage_change'] as const
export type ActivityType = (typeof ACTIVITY_TYPES)[number]

export const FOLLOW_UP_CHANNELS = ['email', 'call', 'linkedin', 'meeting', 'other'] as const
export type FollowUpChannel = (typeof FOLLOW_UP_CHANNELS)[number]

export const PROJECT_STATUSES = ['planning', 'active', 'on_hold', 'completed', 'cancelled'] as const
export type ProjectStatus = (typeof PROJECT_STATUSES)[number]

export const KNOWLEDGE_KINDS = ['note', 'proposal', 'contract', 'case_study', 'template', 'meeting', 'other'] as const
export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number]

export const CORPUS_SOURCE_TYPES = ['doc', 'prospect', 'activity', 'task', 'project'] as const
export type CorpusSourceType = (typeof CORPUS_SOURCE_TYPES)[number]

export const INVOICE_STATUSES = ['draft', 'sent', 'paid'] as const
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number]
/** `overdue` is derived by the server: a sent invoice past its due date. */
export type InvoiceViewStatus = InvoiceStatus | 'overdue'
export const INVOICE_FILTERS = ['draft', 'sent', 'overdue', 'paid', 'outstanding'] as const
export type InvoiceFilter = (typeof INVOICE_FILTERS)[number]

export const EMAIL_PURPOSES = ['follow_up', 'proposal', 'intro', 'thank_you', 'custom'] as const
export type EmailPurpose = (typeof EMAIL_PURPOSES)[number]

// ── Entities ─────────────────────────────────────────────────────────────────
export interface User {
  id: ID
  name: string
  email: string
  hourlyRate: number
  currency: string
  timezone: string
  businessName: string | null
  businessAddress: string | null
  taxId: string | null
  paymentInstructions: string | null
  /** Percent 0-100, the default for new invoices. */
  defaultTaxRate: number
  /** Days from issue to due date for new invoices. */
  paymentTermsDays: number
  /** Round 5: monthly income target in the user's currency (null = none). */
  monthlyIncomeGoal: number | null
  createdAt: Timestamp
}

export interface Task {
  id: ID
  title: string
  description: string | null
  status: TaskStatus
  priority: TaskPriority
  dueDate: ISODate | null
  estimateMinutes: number | null
  projectId: ID | null
  prospectId: ID | null
  parentId: ID | null
  tags: string[]
  position: number
  completedAt: Timestamp | null
  createdAt: Timestamp
  updatedAt: Timestamp
  projectName: string | null
  prospectName: string | null
  subtaskCount: number
  subtaskDoneCount: number
  trackedMinutes: number
  /** Round 3: repeat rule; completing the task creates the next occurrence. */
  recurrence: TaskRecurrence | null
  /** e.g. "Every 2 weeks on Mon, Thu". */
  recurrenceLabel: string | null
  /** The occurrence created when this one was completed. */
  nextOccurrence: { id: ID; dueDate: ISODate | null } | null
}

export const RECURRENCE_FREQS = ['daily', 'weekly', 'monthly'] as const
export type RecurrenceFreq = (typeof RECURRENCE_FREQS)[number]

export interface TaskRecurrence {
  freq: RecurrenceFreq
  /** Every N days/weeks/months (1-365). */
  interval: number
  /** Weekly only: ISO weekdays 1 (Mon) … 7 (Sun); empty = the due date's weekday. */
  weekdays: number[]
  /** Monthly only: day of month 1-31. */
  monthDay: number | null
  until: ISODate | null
}

export type RecurrenceInput = Pick<TaskRecurrence, 'freq'> & Partial<Omit<TaskRecurrence, 'freq'>>

export interface TaskDetail extends Task {
  subtasks: Task[]
}

export interface Prospect {
  id: ID
  name: string
  company: string | null
  email: string | null
  phone: string | null
  website: string | null
  source: ProspectSource
  stage: ProspectStage
  value: number
  probability: number
  tags: string[]
  notes: string | null
  lastContactedAt: Timestamp | null
  lostReason: string | null
  position: number
  createdAt: Timestamp
  updatedAt: Timestamp
  score: number
  nextFollowUpAt: Timestamp | null
  openTaskCount: number
  /** YYYY-MM-DD; drives the revenue forecast. */
  expectedCloseDate: string | null
  stageChangedAt: Timestamp
  daysInStage: number
  /** Set when an open deal is going cold (no contact, stuck in stage, close date passed). */
  stale: StaleInfo | null
}

export type StaleReason = 'close_date_passed' | 'no_contact' | 'stuck_in_stage'

export interface StaleInfo {
  reason: StaleReason
  days: number
  label: string
}

export interface Activity {
  id: ID
  prospectId: ID
  type: ActivityType
  content: string
  occurredAt: Timestamp
  createdAt: Timestamp
}

export interface FollowUp {
  id: ID
  prospectId: ID
  prospectName: string
  title: string
  channel: FollowUpChannel
  dueAt: Timestamp
  done: boolean
  completedAt: Timestamp | null
  createdAt: Timestamp
}

export interface Project {
  id: ID
  name: string
  description: string | null
  status: ProjectStatus
  prospectId: ID | null
  prospectName: string | null
  budget: number | null
  hourlyRate: number | null
  color: string
  startDate: ISODate | null
  dueDate: ISODate | null
  createdAt: Timestamp
  updatedAt: Timestamp
  taskCount: number
  doneTaskCount: number
  trackedMinutes: number
  /** Billable part of trackedMinutes (what earnings and budget use count). */
  billableMinutes: number
}

export interface ProjectDetail extends Project {
  tasks: Task[]
}

export interface ProspectDetail extends Prospect {
  activities: Activity[]
  followUps: FollowUp[]
  tasks: Task[]
  projects: Project[]
}

export interface TimeEntry {
  id: ID
  description: string | null
  taskId: ID | null
  taskTitle: string | null
  projectId: ID | null
  projectName: string | null
  startedAt: Timestamp
  endedAt: Timestamp | null
  minutes: number
  billable: boolean
  /** Set once the entry is billed on an invoice; billed entries are locked. */
  invoiceId: ID | null
  invoiceNumber: string | null
  createdAt: Timestamp
}

export interface InvoiceItem {
  id: ID
  description: string
  /** Hours for time lines, units for manual lines. */
  quantity: number
  unitPrice: number
  amount: number
  source: 'time' | 'manual'
  minutes: number | null
}

export interface Invoice {
  id: ID
  number: string
  status: InvoiceViewStatus
  prospectId: ID | null
  projectId: ID | null
  projectName: string | null
  clientName: string
  clientCompany: string | null
  clientEmail: string | null
  clientAddress: string | null
  issueDate: ISODate
  dueDate: ISODate
  currency: string
  taxRate: number
  discount: number
  subtotal: number
  taxAmount: number
  total: number
  amountDue: number
  daysOverdue: number
  notes: string | null
  sentAt: Timestamp | null
  paidAt: Timestamp | null
  itemCount: number
  billedMinutes: number
  createdAt: Timestamp
  updatedAt: Timestamp
}

export interface InvoiceSender {
  name: string
  email: string
  businessName: string | null
  businessAddress: string | null
  taxId: string | null
  paymentInstructions: string | null
}

export interface InvoiceDetail extends Invoice {
  items: InvoiceItem[]
  from: InvoiceSender
  timeEntries: TimeEntry[]
}

export interface UnbilledGroup {
  projectId: ID | null
  projectName: string | null
  prospectId: ID | null
  prospectName: string | null
  minutes: number
  amount: number
  entryCount: number
  rate: number
  oldestStartedAt: Timestamp
}

export interface UnbilledView {
  minutes: number
  amount: number
  entryCount: number
  groups: UnbilledGroup[]
  entries?: (TimeEntry & { rate: number; amount: number })[]
}

export interface ClientBalance {
  key: string
  clientName: string
  clientCompany: string | null
  prospectId: ID | null
  outstanding: number
  overdue: number
  invoiceCount: number
  oldestDueDate: ISODate
  maxDaysOverdue: number
}

export interface InvoiceSummary {
  currency: string
  outstanding: number
  outstandingCount: number
  overdue: number
  overdueCount: number
  draftTotal: number
  draftCount: number
  paidThisMonth: number
  paidByMonth: { month: string; value: number }[]
  unbilled: { minutes: number; amount: number; entryCount: number }
  byClient: ClientBalance[]
  /** Sent/paid invoices issued in another currency: left out of the figures above (all in `currency`). */
  otherCurrencies?: { currency: string; outstanding: number; overdue: number; paidThisMonth: number; invoiceCount: number }[]
}

export interface Conversation {
  id: ID
  title: string
  /** auto = first message, ai = generated by the copilot, user = renamed (never overwritten). */
  titleSource?: 'auto' | 'ai' | 'user'
  createdAt: Timestamp
  updatedAt: Timestamp
}

export type MessageFeedback = 'up' | 'down'

export interface ChatMessage {
  id: ID
  conversationId: ID
  role: 'user' | 'assistant'
  content: string
  events: AgentEvent[]
  /** Assistant only: telemetry of the agent run that produced this message. */
  run?: RunStats | null
  feedback?: MessageFeedback | null
  createdAt: Timestamp
}

// ---- Agent depth (Round 2): plans, run telemetry, memory, next best actions, usage

export type PlanStepStatus = 'pending' | 'in_progress' | 'done' | 'skipped'

export interface PlanStep {
  id: string
  title: string
  status: PlanStepStatus
}

export interface RunToolTiming {
  id: string
  name: string
  ok: boolean
  ms: number
}

export interface RunStats {
  provider: string | null
  model: string | null
  steps: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  latencyMs: number
  firstTokenMs: number | null
  toolsOffered: number | null
  toolSelection?: 'auto' | 'fallback' | null
  tools: RunToolTiming[]
  retrieval: { searches: number; cacheHits: number; ms: number }
  guardrails: { flagged: number; blocked: number; signals: string[] }
  memory: { used: number; saved: number }
  plan: boolean
  outcome: 'ok' | 'error' | 'confirm' | 'stopped'
}

export type MemoryCategory = 'preference' | 'fact' | 'client' | 'style' | 'other'

export interface Memory {
  id: ID
  content: string
  category: MemoryCategory
  source: 'user' | 'agent'
  pinned: boolean
  createdAt: Timestamp
  updatedAt: Timestamp
}

export interface MemoryInput {
  content: string
  category?: MemoryCategory
  pinned?: boolean
}

export type NextActionKind =
  | 'stop_long_timer'
  | 'chase_invoice'
  | 'overdue_follow_up'
  | 'overdue_task'
  | 'send_draft_invoice'
  | 'bill_unbilled_time'
  | 'revive_cold_deal'
  | 'project_deadline'
  | 'update_close_date'

export interface NextAction {
  id: string
  kind: NextActionKind
  priority: 'high' | 'medium' | 'low'
  score: number
  title: string
  reason: string
  entity: { type: 'invoice' | 'prospect' | 'task' | 'project' | 'time_entry'; id: ID; name: string } | null
  href: string
  /** A ready-made copilot request for this action. */
  prompt: string
}

export interface NextActions {
  generatedAt: Timestamp
  items: NextAction[]
}

export interface AiUsage {
  days: number
  from: string
  runs: number
  conversations: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  avgLatencyMs: number
  p95LatencyMs: number
  avgFirstTokenMs: number | null
  avgSteps: number
  /** Percent of runs that ended in an error (0-100). */
  errorRate: number
  toolCalls: number
  toolErrors: number
  feedback: { up: number; down: number }
  retrieval: { searches: number; cacheHits: number; cacheHitRate: number }
  guardrails: { flagged: number; blocked: number }
  memory: { used: number; saved: number }
  byProvider: { provider: string; runs: number; inputTokens: number; outputTokens: number; avgLatencyMs: number }[]
  topTools: { name: string; calls: number; errors: number; avgMs: number }[]
  byDay: { date: string; runs: number; tokens: number }[]
}

export interface ConversationDetail extends Conversation {
  messages: ChatMessage[]
}

export interface KnowledgeDoc {
  id: ID
  title: string
  kind: KnowledgeKind
  content: string
  tags: string[]
  prospectId: ID | null
  prospectName: string | null
  projectId: ID | null
  projectName: string | null
  wordCount: number
  createdAt: Timestamp
  updatedAt: Timestamp
}

/** List rows omit `content` and carry an `excerpt` (first 240 chars). */
export type KnowledgeDocSummary = Omit<KnowledgeDoc, 'content'> & { excerpt: string }

// ── Responses ────────────────────────────────────────────────────────────────
export interface AuthResponse {
  accessToken: string
  user: User
}

export interface HealthResponse {
  status: 'ok'
  ai: { enabled: boolean }
}

export interface OkResponse {
  ok: true
}

export interface DashboardData {
  tasks: { total: number; open: number; dueToday: number; overdue: number; completedThisWeek: number }
  prospects: {
    total: number
    active: number
    won: number
    lost: number
    pipelineValue: number
    weightedValue: number
    /** Percent of closed deals won; null until a deal has been won or lost. */
    winRate: number | null
    byStage: { stage: ProspectStage; count: number; value: number }[]
  }
  followUps: { dueToday: number; overdue: number; upcoming: FollowUp[] }
  time: {
    minutesThisWeek: number
    billableMinutesThisWeek: number
    earningsThisWeek: number
    byDay: { date: ISODate; minutes: number }[]
  }
  revenue: { wonThisMonth: number; wonByMonth: { month: string; value: number }[]; paidByMonth: { month: string; value: number }[] }
  invoices: {
    outstanding: number
    outstandingCount: number
    overdue: number
    overdueCount: number
    paidThisMonth: number
    draftCount: number
    unbilledAmount: number
    unbilledMinutes: number
  }
  /** Round 5: monthly income goal pacing; null when no goal is set. */
  goal: IncomeGoal | null
  todayTasks: Task[]
  recentActivity: (Activity & { prospectName: string })[]
}

export interface SearchResults {
  tasks: Task[]
  prospects: Prospect[]
  projects: Project[]
}

export interface AiStatus {
  enabled: boolean
  providers: string[]
  primary: string | null
}

export interface ProspectInsights {
  summary: string
  score: number
  nextSteps: string[]
  risks: string[]
  emailDraft?: { subject: string; body: string }
}

export interface Briefing {
  greeting: string
  summary: string
  focus: { title: string; reason: string; taskId?: string; prospectId?: string }[]
  warnings: string[]
}

export interface BreakdownResult {
  subtasks: { title: string; estimateMinutes: number }[]
  created: Task[]
}

export interface EmailDraft {
  subject: string
  body: string
}

export interface RagStats {
  chunks: number
  documents: number
  lastSyncedAt: Timestamp | null
  embedder: string
}

export interface RetrievedChunk {
  chunkId: string
  corpusId: string
  sourceType: CorpusSourceType
  entityId: ID
  title: string
  text: string
  score: number
  scores: { bm25?: number; dense?: number; rrf?: number; rerank?: number }
  metadata: Record<string, unknown>
}

export interface RagSearchResponse {
  query: string
  rewrittenQueries: string[]
  results: RetrievedChunk[]
  timingsMs: Record<string, number>
}

// ── Request bodies ───────────────────────────────────────────────────────────
export interface TaskInput {
  title: string
  description?: string | null
  status?: TaskStatus
  priority?: TaskPriority
  dueDate?: ISODate | null
  estimateMinutes?: number | null
  projectId?: ID | null
  prospectId?: ID | null
  parentId?: ID | null
  tags?: string[]
  recurrence?: RecurrenceInput | null
}

export interface TaskFilters {
  status?: TaskStatus
  priority?: TaskPriority
  projectId?: ID
  prospectId?: ID
  parentId?: ID
  q?: string
  due?: 'today' | 'overdue' | 'week' | 'none'
  includeDone?: boolean
  tag?: string
  recurring?: boolean
}

export interface BulkTaskPatch {
  status?: TaskStatus
  priority?: TaskPriority
  dueDate?: ISODate | null
  projectId?: ID | null
  prospectId?: ID | null
  tags?: string[]
  addTags?: string[]
}

export interface BulkTasksResult {
  ok: true
  updated: number
  deleted: number
  spawned: number
  tasks: Task[]
}

export interface ProspectInput {
  name: string
  company?: string | null
  email?: string | null
  phone?: string | null
  website?: string | null
  source?: ProspectSource
  stage?: ProspectStage
  value?: number
  probability?: number
  tags?: string[]
  notes?: string | null
  lostReason?: string | null
  expectedCloseDate?: string | null
}

export interface ProspectFilters {
  stage?: ProspectStage
  source?: ProspectSource
  q?: string
  stale?: boolean
}

// ---------------------------------------------------------------- Round 4: pipeline intelligence

export interface FunnelStep {
  stage: ProspectStage
  reached: number
  value: number
  current: number
  /** % (0-100) of the previous step that reached this one; null for the first. */
  conversion: number | null
}

export interface StageVelocity {
  stage: ProspectStage
  avgDays: number | null
  medianDays: number | null
  samples: number
  openDeals: number
  openAvgDays: number | null
}

export interface SourceStats {
  source: ProspectSource
  deals: number
  open: number
  won: number
  lost: number
  winRate: number | null
  wonValue: number
  pipelineValue: number
  avgDealSize: number | null
}

export interface ForecastMonth {
  /** YYYY-MM */
  month: string
  won: number
  weighted: number
  bestCase: number
  deals: number
  overdueDeals: number
}

export interface StaleDeal extends StaleInfo {
  id: ID
  name: string
  company: string | null
  stage: ProspectStage
  value: number
  probability: number
}

export interface PipelineAnalytics {
  generatedAt: Timestamp
  months: number
  from: string
  today: string
  summary: {
    openDeals: number
    pipelineValue: number
    weightedValue: number
    won: number
    lost: number
    winRate: number | null
    wonValue: number
    avgDealSize: number | null
    avgCycleDays: number | null
    staleCount: number
    staleValue: number
    weightedNext90Days: number
  }
  funnel: FunnelStep[]
  velocity: StageVelocity[]
  bySource: SourceStats[]
  forecast: { months: ForecastMonth[]; unscheduled: { deals: number; value: number; weighted: number } }
  lostReasons: { reason: string; count: number; value: number }[]
  staleDeals: StaleDeal[]
}

export type DuplicateReason = 'same_email' | 'same_phone' | 'same_name_company' | 'same_name'

export interface DuplicateGroup {
  reason: DuplicateReason
  label: string
  prospects: Prospect[]
}

export const MERGE_FIELDS = ['name', 'company', 'email', 'phone', 'website', 'source', 'stage', 'value', 'probability', 'expectedCloseDate', 'lostReason'] as const
export type MergeField = (typeof MERGE_FIELDS)[number]
export type MergeChoice = 'target' | 'source'

export type ImportEntity = 'prospects' | 'tasks'
export type ImportRowStatus = 'new' | 'duplicate' | 'invalid'
export type ImportDuplicateMode = 'skip' | 'update' | 'create'

export interface ImportRowPreview {
  row: number
  status: ImportRowStatus
  data: Record<string, unknown>
  errors: string[]
  warnings: string[]
  duplicateOf: { id: ID | null; label: string; row: number | null } | null
}

export interface ImportPreview {
  entity: ImportEntity
  headers: string[]
  /** field key → CSV header (unmapped fields are absent) */
  mapping: Record<string, string>
  suggestedMapping: Record<string, string>
  fields: { key: string; label: string; required: boolean }[]
  totalRows: number
  counts: Record<ImportRowStatus, number>
  rows: ImportRowPreview[]
}

export interface ImportResult {
  entity: ImportEntity
  created: number
  updated: number
  skipped: number
  invalid: number
  errors: { row: number; message: string }[]
}

export interface TemplateVariable {
  name: string
  description: string
  example: string
}

export interface TemplateSummary {
  id: ID
  title: string
  tags: string[]
  excerpt: string
  variables: string[]
  hasSubject: boolean
  updatedAt: Timestamp
}

export interface TemplateList {
  variables: TemplateVariable[]
  templates: TemplateSummary[]
}

export interface RenderedTemplate {
  templateId: ID | null
  title: string | null
  prospectId: ID | null
  subject: string | null
  body: string
  variables: { name: string; value: string | null; missing: boolean }[]
  missing: string[]
  unknown: string[]
}

export interface ProposalSource {
  ref: number
  title: string | null
  source: string | null
  date: string | null
}

export interface GeneratedProposal {
  title: string
  summary: string
  markdown: string
  sections: { heading: string; body: string }[]
  pricing: { items: { description: string; amount: number; hours: number | null }[]; total: number; currency: string }
  timelineWeeks: number | null
  assumptions: string[]
  nextStep: string
  sources: ProposalSource[]
  warnings: string[]
}

export interface ActivityInput {
  type: ActivityType
  content: string
  occurredAt?: Timestamp
}

export type FollowUpStatusFilter = 'pending' | 'done' | 'overdue' | 'today' | 'all'

export interface FollowUpInput {
  prospectId: ID
  title: string
  channel?: FollowUpChannel
  dueAt: Timestamp
}

export interface FollowUpPatch {
  title?: string
  channel?: FollowUpChannel
  dueAt?: Timestamp
  done?: boolean
}

export interface ProjectInput {
  name: string
  description?: string | null
  status?: ProjectStatus
  prospectId?: ID | null
  budget?: number | null
  hourlyRate?: number | null
  color?: string
  startDate?: ISODate | null
  dueDate?: ISODate | null
}

export interface TimeEntryFilters {
  from?: ISODate
  to?: ISODate
  projectId?: ID
  taskId?: ID
}

export interface TimeEntryInput {
  description?: string | null
  taskId?: ID | null
  projectId?: ID | null
  startedAt: Timestamp
  endedAt: Timestamp
  billable?: boolean
}

export interface StartTimerInput {
  description?: string | null
  taskId?: ID | null
  projectId?: ID | null
  billable?: boolean
}

export interface InvoiceLineInput {
  /** Existing line id (PATCH only): keeps a time line linked to its entries. */
  id?: ID
  description: string
  quantity: number
  unitPrice: number
}

interface InvoiceFieldsInput {
  clientName?: string | null
  clientCompany?: string | null
  clientEmail?: string | null
  clientAddress?: string | null
  issueDate?: ISODate
  dueDate?: ISODate
  taxRate?: number
  discount?: number
  notes?: string | null
}

export interface InvoiceInput extends InvoiceFieldsInput {
  prospectId?: ID | null
  projectId?: ID | null
  items?: InvoiceLineInput[]
  timeEntryIds?: ID[]
  includeUnbilledTime?: boolean
  from?: ISODate
  to?: ISODate
}

export interface InvoicePatch extends InvoiceFieldsInput {
  status?: InvoiceStatus
  paidAt?: Timestamp
  items?: InvoiceLineInput[]
}

export interface InvoiceFilters {
  status?: InvoiceFilter
  prospectId?: ID
  projectId?: ID
  q?: string
}

export interface UnbilledFilters {
  projectId?: ID
  prospectId?: ID
  from?: ISODate
  to?: ISODate
  entries?: boolean
}

export type BillingProfile = Pick<User, 'businessName' | 'businessAddress' | 'taxId' | 'paymentInstructions' | 'defaultTaxRate' | 'paymentTermsDays'>

export interface KnowledgeInput {
  title: string
  kind?: KnowledgeKind
  content: string
  tags?: string[]
  prospectId?: ID | null
  projectId?: ID | null
}

export interface KnowledgeFilters {
  q?: string
  kind?: KnowledgeKind
  prospectId?: ID
  projectId?: ID
}

export interface ChatContext {
  page?: string
  entityType?: 'task' | 'prospect' | 'project'
  entityId?: ID
}

export interface ChatRequest {
  conversationId?: ID
  message?: string
  /** Retry/regenerate: the server id of the answer being replaced (the stored user message is reused). */
  retryOf?: ID
  action?: { id: string; approved: boolean }
  context?: ChatContext
}

// ── Daily productivity (Round 3) ─────────────────────────────────────────────
export const CALENDAR_ITEM_TYPES = ['task', 'follow_up', 'invoice', 'project'] as const
export type CalendarItemType = (typeof CALENDAR_ITEM_TYPES)[number]

export interface CalendarItem {
  /** `${type}:${entityId}` */
  id: string
  type: CalendarItemType
  entityId: ID
  title: string
  date: ISODate
  /** Local `HH:mm` for follow-ups. */
  time: string | null
  done: boolean
  overdue: boolean
  subtitle: string | null
  priority: TaskPriority | null
  color: string | null
  amount: number | null
  recurrence: string | null
  movable: boolean
  href: string
}

export interface CalendarView {
  from: ISODate
  to: ISODate
  today: ISODate
  items: CalendarItem[]
}

export type NotificationKind = 'task_overdue' | 'task_due' | 'follow_up_overdue' | 'follow_up_due' | 'invoice_overdue' | 'timer_running' | 'project_due'
export type NotificationSeverity = 'danger' | 'warning' | 'info'

export interface AppNotification {
  id: string
  kind: NotificationKind
  severity: NotificationSeverity
  title: string
  body: string
  at: Timestamp
  href: string
  entity: { type: 'task' | 'follow_up' | 'invoice' | 'time_entry' | 'project'; id: ID }
  read: boolean
}

export interface NotificationFeed {
  generatedAt: Timestamp
  unread: number
  items: AppNotification[]
}

export type ViewScope = 'tasks' | 'prospects'

export interface SavedView {
  id: ID
  scope: ViewScope
  name: string
  filters: Record<string, string>
  position: number
  createdAt: Timestamp
  updatedAt: Timestamp
}

// ── Agent SSE events ─────────────────────────────────────────────────────────
export interface SourceItem {
  ref: number
  title: string
  sourceType: CorpusSourceType
  entityId: ID
  snippet: string
  score: number
  /** Not in the contract; used when present to link activity sources to their prospect. */
  prospectId?: ID | null
  metadata?: Record<string, unknown>
}

export type AgentEvent =
  | { type: 'conversation'; conversationId: string; messageId?: string }
  | { type: 'start'; provider: string; model: string }
  | { type: 'status'; text: string }
  | { type: 'text'; delta: string }
  | { type: 'tool_call'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; ok: boolean; summary: string; data?: unknown; durationMs?: number }
  | { type: 'confirm'; id: string; name: string; input: Record<string, unknown>; summary: string }
  | { type: 'sources'; items: SourceItem[] }
  | { type: 'plan'; steps: PlanStep[] }
  | { type: 'title'; title: string }
  | ({ type: 'run' } & RunStats)
  | { type: 'error'; message: string }
  | { type: 'done' }

export type AgentEventType = AgentEvent['type']

// ---------------------------------------------------------------- Round 5: production readiness and finish

export type IncomeGoalStatus = 'reached' | 'on_track' | 'behind'

export interface IncomeGoal {
  month: string
  target: number
  /** Invoices paid this month. */
  collected: number
  /** Outstanding invoices due by month end (incl. overdue). */
  invoicedDue: number
  /** Weighted value of open deals expected to close this month. */
  pipelineWeighted: number
  projected: number
  /** collected / target in percent (may exceed 100). */
  progress: number
  /** Share of the month elapsed, percent. */
  expectedProgress: number
  remaining: number
  daysLeft: number
  neededPerDay: number
  status: IncomeGoalStatus
}

export type OnboardingStepId = 'profile' | 'prospect' | 'project' | 'task' | 'time' | 'invoice' | 'knowledge' | 'goal' | 'copilot'

export interface OnboardingStep {
  id: OnboardingStepId
  title: string
  description: string
  done: boolean
  href: string
}

export interface Onboarding {
  steps: OnboardingStep[]
  completed: number
  total: number
  progress: number
  allDone: boolean
  dismissed: boolean
}

export type TimesheetBillable = 'all' | 'billable' | 'non_billable'

export interface TimesheetFilters {
  from?: ISODate
  to?: ISODate
  projectId?: ID
  prospectId?: ID
  billable?: TimesheetBillable
}

export interface TimesheetLine {
  id: ID
  date: ISODate
  startedAt: Timestamp
  endedAt: Timestamp
  minutes: number
  description: string | null
  taskId: ID | null
  taskTitle: string | null
  projectId: ID | null
  projectName: string | null
  clientName: string | null
  billable: boolean
  rate: number
  amount: number
  invoiceNumber: string | null
}

export interface Timesheet {
  from: ISODate
  to: ISODate
  timezone: string
  currency: string
  totals: { minutes: number; billableMinutes: number; nonBillableMinutes: number; amount: number; entries: number; days: number; activeDays: number }
  byProject: { projectId: ID | null; projectName: string | null; color: string | null; clientName: string | null; minutes: number; billableMinutes: number; amount: number; entries: number }[]
  byTask: { taskId: ID | null; taskTitle: string | null; projectName: string | null; minutes: number }[]
  byDay: { date: ISODate; minutes: number; billableMinutes: number }[]
  entries: TimesheetLine[]
  filters: { projectId: ID | null; prospectId: ID | null; billable: TimesheetBillable }
  project: { id: ID; name: string } | null
  client: { id: ID; name: string; company: string | null } | null
  freelancer: { name: string; businessName: string | null; email: string }
}

export interface AccountExport {
  format: 'freelancepilot-export'
  version: number
  exportedAt: Timestamp
  user: User
  counts: Record<string, number>
  data: Record<string, Record<string, unknown>[]>
}
