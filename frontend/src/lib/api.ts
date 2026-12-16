import { browserTimeZone } from '@/lib/format'
import { isAbortError } from '@/lib/utils'
import { getToken } from '@/stores/auth'
import type {
  Activity,
  ActivityInput,
  AiStatus,
  AiUsage,
  AuthResponse,
  BreakdownResult,
  Briefing,
  ChatRequest,
  Conversation,
  ConversationDetail,
  CorpusSourceType,
  DashboardData,
  EmailDraft,
  EmailPurpose,
  FollowUp,
  FollowUpInput,
  FollowUpPatch,
  FollowUpStatusFilter,
  HealthResponse,
  ID,
  Invoice,
  InvoiceDetail,
  InvoiceFilters,
  InvoiceInput,
  InvoicePatch,
  InvoiceSummary,
  KnowledgeDoc,
  KnowledgeDocSummary,
  KnowledgeFilters,
  KnowledgeInput,
  KnowledgeKind,
  Memory,
  MemoryCategory,
  MemoryInput,
  MessageFeedback,
  NextActions,
  OkResponse,
  Project,
  ProjectDetail,
  ProjectInput,
  ProjectStatus,
  Prospect,
  ProspectDetail,
  ProspectFilters,
  ProspectInput,
  ProspectInsights,
  ProspectStage,
  RagSearchResponse,
  RagStats,
  SearchResults,
  StartTimerInput,
  Task,
  TaskDetail,
  TaskFilters,
  TaskInput,
  TaskStatus,
  TimeEntry,
  TimeEntryFilters,
  TimeEntryInput,
  UnbilledFilters,
  UnbilledView,
  User,
  BillingProfile,
  BulkTaskPatch,
  BulkTasksResult,
  CalendarItem,
  CalendarItemType,
  CalendarView,
  NotificationFeed,
  SavedView,
  ViewScope,
  PipelineAnalytics,
  DuplicateGroup,
  MergeField,
  MergeChoice,
  ImportEntity,
  ImportPreview,
  ImportResult,
  ImportDuplicateMode,
  TemplateList,
  RenderedTemplate,
  GeneratedProposal,
  Onboarding,
  Timesheet,
  TimesheetFilters,
  AccountExport,
} from '@/types'

export const API_BASE = `${(import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '')}/api`
export const IS_MOCK = import.meta.env.VITE_MOCK === 'true'

export class ApiError extends Error {
  readonly status: number
  readonly code?: string
  readonly details: string[]

  constructor(status: number, message: string, code?: string, details: string[] = []) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }

  get isAiDisabled() {
    return this.status === 503 && this.code === 'AI_DISABLED'
  }
}

/** The record does not exist (or is not this account's): only then may a page say "not found". */
export function isNotFound(error: unknown) {
  return error instanceof ApiError && error.status === 404
}

export function errorMessage(err: unknown, fallback = 'Something went wrong') {
  if (err instanceof ApiError) return err.message || fallback
  if (err instanceof Error) return err.message || fallback
  return fallback
}

interface ApiHandlers {
  onUnauthorized?: () => void
  onAiDisabled?: () => void
}

let handlers: ApiHandlers = {}

/** Wire global side effects (logout on 401, hide AI on 503 AI_DISABLED). Called once by the app shell. */
export function configureApi(next: ApiHandlers) {
  handlers = { ...handlers, ...next }
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>

let mockFetchPromise: Promise<FetchLike> | null = null

/** Real fetch, or the dev-only in-browser mock server (dynamic import → never in prod bundles). */
async function getFetch(): Promise<FetchLike> {
  if (IS_MOCK) {
    mockFetchPromise ??= import('@/mocks/server').then((m) => m.mockFetch)
    return mockFetchPromise
  }
  return (input, init) => fetch(input, init)
}

type QueryValue = string | number | boolean | null | undefined

export function buildQuery(params?: Record<string, QueryValue>) {
  if (!params) return ''
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue
    sp.set(k, String(v))
  }
  const s = sp.toString()
  return s ? `?${s}` : ''
}

interface RequestOptions {
  body?: unknown
  query?: Record<string, QueryValue>
  auth?: boolean
  signal?: AbortSignal
  headers?: Record<string, string>
  /** Let the request outlive the page (used to flush pending deletes on unload). */
  keepalive?: boolean
}

async function toApiError(res: Response): Promise<ApiError> {
  let message = res.statusText || `Request failed (${res.status})`
  let code: string | undefined
  let details: string[] = []
  try {
    const text = await res.text()
    if (text) {
      const data = JSON.parse(text) as { message?: string | string[]; error?: string }
      if (Array.isArray(data.message)) {
        details = data.message
        message = data.message.join(', ')
      } else if (typeof data.message === 'string') {
        message = data.message
      }
      code = data.error
    }
  } catch {
    /* non-JSON error body */
  }
  return new ApiError(res.status, message, code, details)
}

/** Low-level fetch with auth header + error normalisation. Returns the raw Response when ok. */
export async function rawRequest(method: string, path: string, opts: RequestOptions = {}): Promise<Response> {
  const { body, query, auth = true, signal, keepalive } = opts
  const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers }
  const token = getToken()
  if (auth && token) headers.Authorization = `Bearer ${token}`
  let payload: BodyInit | undefined
  if (body instanceof FormData) payload = body
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }

  const doFetch = await getFetch()
  let res: Response
  try {
    res = await doFetch(`${API_BASE}${path}${buildQuery(query)}`, { method, headers, body: payload, signal, ...(keepalive ? { keepalive } : {}) })
  } catch (err) {
    if (isAbortError(err)) throw err
    throw new ApiError(0, 'Can’t reach the server. Check your connection or that the backend is running.')
  }

  if (!res.ok) {
    const error = await toApiError(res)
    // A 401 only ends the session when it is about the session: not a wrong current password
    // (WRONG_PASSWORD on password change / account deletion), and not a reply to a request sent with
    // a token that has since been replaced (e.g. by a password change in this or another tab).
    if (res.status === 401 && auth && token && token === getToken() && error.code !== 'WRONG_PASSWORD') handlers.onUnauthorized?.()
    if (error.isAiDisabled) handlers.onAiDisabled?.()
    throw error
  }
  return res
}

export async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await rawRequest(method, path, opts)
  if (res.status === 204) return null as T
  const text = await res.text()
  // NestJS sends an empty body for `null` (e.g. GET /time-entries/running with no timer).
  if (!text) return null as T
  return JSON.parse(text) as T
}

const get = <T>(path: string, opts?: RequestOptions) => request<T>('GET', path, opts)
const post = <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('POST', path, { ...opts, body })
const patch = <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('PATCH', path, { ...opts, body })
const del = <T = OkResponse>(path: string, opts?: RequestOptions) => request<T>('DELETE', path, opts)

const enc = encodeURIComponent

export interface ReorderTaskItem {
  id: ID
  status: TaskStatus
  position: number
}

export interface ReorderProspectItem {
  id: ID
  stage: ProspectStage
  position: number
}

export interface RagSearchInput {
  query: string
  k?: number
  sourceTypes?: CorpusSourceType[]
}

export const api = {
  health: () => get<HealthResponse>('/health', { auth: false }),

  auth: {
    login: (body: { email: string; password: string }) => post<AuthResponse>('/auth/login', body, { auth: false }),
    /** New accounts start in the device's time zone (the server would otherwise assume UTC). */
    register: (body: { name: string; email: string; password: string; timezone?: string }) => {
      const timezone = body.timezone ?? browserTimeZone()
      return post<AuthResponse>('/auth/register', timezone ? { ...body, timezone } : body, { auth: false })
    },
    demo: () => post<AuthResponse>('/auth/demo', undefined, { auth: false }),
    me: () => get<User>('/auth/me'),
    updateMe: (body: Partial<Pick<User, 'name' | 'hourlyRate' | 'currency' | 'timezone' | 'monthlyIncomeGoal'> & BillingProfile>) =>
      patch<User>('/auth/me', body),
    /** Signs out every other session; returns a fresh token for this one. */
    changePassword: (body: { currentPassword: string; newPassword: string }) => post<AuthResponse>('/auth/password', body),
    revokeSessions: () => post<AuthResponse>('/auth/sessions/revoke'),
    exportData: () => get<AccountExport>('/auth/export'),
    deleteAccount: (password: string) => del<{ ok: true; ragPurged: boolean }>('/auth/me', { body: { password } }),
  },

  onboarding: {
    get: () => get<Onboarding>('/onboarding'),
    setDismissed: (dismissed: boolean) => patch<Onboarding>('/onboarding', { dismissed }),
  },

  reports: {
    timesheet: (filters: TimesheetFilters = {}) => get<Timesheet>('/reports/timesheet', { query: { ...filters } }),
    timesheetCsv: async (filters: TimesheetFilters = {}) => {
      const res = await rawRequest('GET', '/reports/timesheet.csv', { query: { ...filters }, headers: { Accept: 'text/csv' } })
      const disposition = res.headers.get('Content-Disposition') ?? ''
      const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'timesheet.csv'
      return { filename, blob: await res.blob() }
    },
  },

  tasks: {
    list: (filters: TaskFilters = {}) => get<Task[]>('/tasks', { query: { ...filters } }),
    get: (id: ID) => get<TaskDetail>(`/tasks/${enc(id)}`),
    create: (body: TaskInput) => post<Task>('/tasks', body),
    update: (id: ID, body: Partial<TaskInput>) => patch<Task>(`/tasks/${enc(id)}`, body),
    remove: (id: ID, opts?: { keepalive?: boolean }) => del(`/tasks/${enc(id)}`, opts),
    reorder: (items: ReorderTaskItem[]) => post<OkResponse>('/tasks/reorder', { items }),
    /** One transaction: the same patch for every task, or delete them all. */
    bulk: (ids: ID[], action: 'update' | 'delete', patch?: BulkTaskPatch, opts?: { keepalive?: boolean }) =>
      post<BulkTasksResult>('/tasks/bulk', { ids, action, ...(patch ? { patch } : {}) }, opts),
  },

  calendar: {
    range: (from: string, to: string, types?: CalendarItemType[]) =>
      get<CalendarView>('/calendar', { query: { from, to, types: types?.length ? types.join(',') : undefined } }),
    reschedule: (body: { type: CalendarItemType; id: ID; date: string }) => post<CalendarItem>('/calendar/reschedule', body),
  },

  notifications: {
    feed: () => get<NotificationFeed>('/notifications'),
    read: (body: { ids?: string[]; all?: boolean }) => post<NotificationFeed>('/notifications/read', body),
    unread: (ids: string[]) => post<NotificationFeed>('/notifications/unread', { ids }),
  },

  views: {
    list: (scope?: ViewScope) => get<SavedView[]>('/views', { query: { scope } }),
    create: (body: { scope: ViewScope; name: string; filters: Record<string, string> }) => post<SavedView>('/views', body),
    update: (id: ID, body: { name?: string; filters?: Record<string, string>; position?: number }) => patch<SavedView>(`/views/${enc(id)}`, body),
    remove: (id: ID) => del(`/views/${enc(id)}`),
  },

  prospects: {
    list: (filters: ProspectFilters = {}) => get<Prospect[]>('/prospects', { query: { ...filters } }),
    get: (id: ID) => get<ProspectDetail>(`/prospects/${enc(id)}`),
    create: (body: ProspectInput) => post<Prospect>('/prospects', body),
    update: (id: ID, body: Partial<ProspectInput>) => patch<Prospect>(`/prospects/${enc(id)}`, body),
    remove: (id: ID) => del(`/prospects/${enc(id)}`),
    reorder: (items: ReorderProspectItem[]) => post<OkResponse>('/prospects/reorder', { items }),
    activities: (id: ID) => get<Activity[]>(`/prospects/${enc(id)}/activities`),
    addActivity: (id: ID, body: ActivityInput) => post<Activity>(`/prospects/${enc(id)}/activities`, body),
    analytics: (months = 6) => get<PipelineAnalytics>('/prospects/analytics', { query: { months } }),
    duplicates: () => get<DuplicateGroup[]>('/prospects/duplicates'),
    /** Moves the source's history into the target and deletes the source. */
    merge: (targetId: ID, sourceId: ID, fields?: Partial<Record<MergeField, MergeChoice>>) =>
      post<ProspectDetail>(`/prospects/${enc(targetId)}/merge`, { sourceId, ...(fields && Object.keys(fields).length ? { fields } : {}) }),
  },

  importExport: {
    /** Downloads a CSV export; resolves with the file name and contents. */
    exportCsv: async (entity: ImportEntity) => {
      const res = await rawRequest('GET', `/export/${enc(entity)}`, { headers: { Accept: 'text/csv' } })
      const disposition = res.headers.get('Content-Disposition') ?? ''
      const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? `${entity}.csv`
      return { filename, blob: await res.blob() }
    },
    preview: (entity: ImportEntity, csv: string, mapping?: Record<string, string>) =>
      post<ImportPreview>(`/import/${enc(entity)}/preview`, { csv, ...(mapping ? { mapping } : {}) }),
    commit: (entity: ImportEntity, csv: string, mapping: Record<string, string>, duplicates: ImportDuplicateMode) =>
      post<ImportResult>(`/import/${enc(entity)}`, { csv, mapping, duplicates }),
  },

  templates: {
    list: () => get<TemplateList>('/templates'),
    render: (body: { templateId?: ID; content?: string; prospectId?: ID }) => post<RenderedTemplate>('/templates/render', body),
  },

  followUps: {
    list: (params: { status?: FollowUpStatusFilter; prospectId?: ID } = {}) =>
      get<FollowUp[]>('/follow-ups', { query: params }),
    create: (body: FollowUpInput) => post<FollowUp>('/follow-ups', body),
    update: (id: ID, body: FollowUpPatch) => patch<FollowUp>(`/follow-ups/${enc(id)}`, body),
    remove: (id: ID, opts?: { keepalive?: boolean }) => del(`/follow-ups/${enc(id)}`, opts),
  },

  projects: {
    list: (params: { status?: ProjectStatus } = {}) => get<Project[]>('/projects', { query: params }),
    get: (id: ID) => get<ProjectDetail>(`/projects/${enc(id)}`),
    create: (body: ProjectInput) => post<Project>('/projects', body),
    update: (id: ID, body: Partial<ProjectInput>) => patch<Project>(`/projects/${enc(id)}`, body),
    remove: (id: ID) => del(`/projects/${enc(id)}`),
  },

  time: {
    list: (filters: TimeEntryFilters = {}) => get<TimeEntry[]>('/time-entries', { query: { ...filters } }),
    create: (body: TimeEntryInput) => post<TimeEntry>('/time-entries', body),
    update: (id: ID, body: Partial<TimeEntryInput>) => patch<TimeEntry>(`/time-entries/${enc(id)}`, body),
    remove: (id: ID, opts?: { keepalive?: boolean }) => del(`/time-entries/${enc(id)}`, opts),
    running: () => get<TimeEntry | null>('/time-entries/running'),
    start: (body: StartTimerInput = {}) => post<TimeEntry>('/time-entries/start', body),
    stop: () => post<TimeEntry | null>('/time-entries/stop'),
  },

  invoices: {
    list: (filters: InvoiceFilters = {}) => get<Invoice[]>('/invoices', { query: { ...filters } }),
    get: (id: ID) => get<InvoiceDetail>(`/invoices/${enc(id)}`),
    create: (body: InvoiceInput) => post<InvoiceDetail>('/invoices', body),
    update: (id: ID, body: InvoicePatch) => patch<InvoiceDetail>(`/invoices/${enc(id)}`, body),
    remove: (id: ID) => del(`/invoices/${enc(id)}`),
    summary: () => get<InvoiceSummary>('/invoices/summary'),
    unbilled: (filters: UnbilledFilters = {}) => get<UnbilledView>('/invoices/unbilled', { query: { ...filters } }),
  },

  dashboard: () => get<DashboardData>('/dashboard'),
  nextActions: (limit = 8) => get<NextActions>('/dashboard/next-actions', { query: { limit } }),

  search: (q: string, signal?: AbortSignal) => get<SearchResults>('/search', { query: { q }, signal }),

  knowledge: {
    list: (filters: KnowledgeFilters = {}) => get<KnowledgeDocSummary[]>('/knowledge', { query: { ...filters } }),
    get: (id: ID) => get<KnowledgeDoc>(`/knowledge/${enc(id)}`),
    create: (body: KnowledgeInput) => post<KnowledgeDoc>('/knowledge', body),
    update: (id: ID, body: Partial<KnowledgeInput>) => patch<KnowledgeDoc>(`/knowledge/${enc(id)}`, body),
    remove: (id: ID) => del(`/knowledge/${enc(id)}`),
    upload: (file: File, opts: { kind?: KnowledgeKind; prospectId?: ID; projectId?: ID } = {}) => {
      const form = new FormData()
      form.append('file', file)
      if (opts.kind) form.append('kind', opts.kind)
      if (opts.prospectId) form.append('prospectId', opts.prospectId)
      if (opts.projectId) form.append('projectId', opts.projectId)
      return post<KnowledgeDoc>('/knowledge/upload', form)
    },
  },

  ai: {
    /** `refresh` asks the backend to re-check the AI service instead of answering from its cache. */
    status: (refresh = false) => get<AiStatus>('/ai/status', refresh ? { query: { refresh: true } } : undefined),
    conversations: () => get<Conversation[]>('/ai/conversations'),
    conversation: (id: ID) => get<ConversationDetail>(`/ai/conversations/${enc(id)}`),
    deleteConversation: (id: ID) => del(`/ai/conversations/${enc(id)}`),
    renameConversation: (id: ID, title: string) => patch<Conversation>(`/ai/conversations/${enc(id)}`, { title }),
    feedback: (messageId: ID, feedback: MessageFeedback | null) =>
      patch<{ id: ID; feedback: MessageFeedback | null }>(`/ai/messages/${enc(messageId)}/feedback`, { feedback }),
    usage: (days = 30) => get<AiUsage>('/ai/usage', { query: { days } }),
    memories: {
      list: (filters: { q?: string; category?: MemoryCategory } = {}) => get<Memory[]>('/ai/memories', { query: { ...filters } }),
      create: (body: MemoryInput) => post<Memory & { created: boolean }>('/ai/memories', body),
      update: (id: ID, body: Partial<MemoryInput>) => patch<Memory>(`/ai/memories/${enc(id)}`, body),
      remove: (id: ID) => del(`/ai/memories/${enc(id)}`),
      clear: () => del<{ ok: true; deleted: number }>('/ai/memories'),
    },
    insights: (prospectId: ID) => post<ProspectInsights>(`/ai/insights/prospect/${enc(prospectId)}`),
    briefing: () => post<Briefing>('/ai/briefing'),
    breakdown: (taskId: ID, create = true) => post<BreakdownResult>(`/ai/tasks/${enc(taskId)}/breakdown`, { create }),
    draftEmail: (body: { prospectId: ID; purpose: EmailPurpose; notes?: string }) =>
      post<EmailDraft>('/ai/draft-email', body),
    proposal: (body: { prospectId: ID; brief?: string }) => post<GeneratedProposal>('/ai/proposals', body),
    ragStats: () => get<RagStats>('/ai/rag/stats'),
    ragSearch: (body: RagSearchInput) => post<RagSearchResponse>('/ai/rag/search', body),
    ragReindex: () => post<unknown>('/ai/rag/reindex'),
    /** Opens the agent SSE stream. Resolves once headers arrive; read `res.body` incrementally. */
    chat: (body: ChatRequest, signal?: AbortSignal) =>
      rawRequest('POST', '/ai/chat', { body, signal, headers: { Accept: 'text/event-stream' } }),
  },
}

export type Api = typeof api
