import type { FollowUpStatusFilter, ID, InvoiceFilters, UnbilledFilters, KnowledgeFilters, ProjectStatus, ProspectFilters, TaskFilters, TimeEntryFilters, TimesheetFilters } from '@/types'

/** Centralised TanStack Query keys. Top-level segment = invalidation scope. */
export const qk = {
  me: ['me'] as const,
  dashboard: ['dashboard'] as const,
  nextActions: ['dashboard', 'next-actions'] as const,
  // Under `dashboard`: every write that refreshes the dashboard also re-derives the checklist.
  onboarding: ['dashboard', 'onboarding'] as const,
  tasks: (f: TaskFilters = {}) => ['tasks', f] as const,
  task: (id: ID) => ['task', id] as const,
  prospects: (f: ProspectFilters = {}) => ['prospects', f] as const,
  prospect: (id: ID) => ['prospect', id] as const,
  // Under the `prospects` scope so every prospect change refreshes them.
  pipelineAnalytics: (months: number) => ['prospects', 'analytics', months] as const,
  duplicates: ['prospects', 'duplicates'] as const,
  // Under `knowledge`: templates are knowledge docs of kind "template".
  templates: ['knowledge', 'templates'] as const,
  followUps: (f: { status?: FollowUpStatusFilter; prospectId?: ID } = {}) => ['follow-ups', f] as const,
  projects: (f: { status?: ProjectStatus } = {}) => ['projects', f] as const,
  project: (id: ID) => ['project', id] as const,
  timeEntries: (f: TimeEntryFilters = {}) => ['time-entries', f] as const,
  timesheet: (f: TimesheetFilters = {}) => ['time-entries', 'timesheet', f] as const,
  timer: ['timer'] as const,
  invoices: (f: InvoiceFilters = {}) => ['invoices', f] as const,
  invoice: (id: ID) => ['invoice', id] as const,
  invoiceSummary: ['invoices', 'summary'] as const,
  unbilled: (f: UnbilledFilters = {}) => ['unbilled', f] as const,
  search: (q: string) => ['search', q] as const,
  knowledge: (f: KnowledgeFilters = {}) => ['knowledge', f] as const,
  knowledgeDoc: (id: ID) => ['knowledge-doc', id] as const,
  calendar: (from: string, to: string) => ['calendar', from, to] as const,
  notifications: ['notifications'] as const,
  views: (scope: string) => ['views', scope] as const,
  aiStatus: ['ai', 'status'] as const,
  conversations: ['ai', 'conversations'] as const,
  conversation: (id: ID) => ['ai', 'conversation', id] as const,
  ragStats: ['ai', 'rag', 'stats'] as const,
  briefing: ['ai', 'briefing'] as const,
  memories: ['ai', 'memories'] as const,
  aiUsage: (days: number) => ['ai', 'usage', days] as const,
}

export type Scope =
  | 'tasks'
  | 'task'
  | 'prospects'
  | 'prospect'
  | 'follow-ups'
  | 'projects'
  | 'project'
  | 'time-entries'
  | 'timer'
  | 'dashboard'
  | 'knowledge'
  | 'knowledge-doc'
  | 'search'
  | 'invoices'
  | 'invoice'
  | 'unbilled'
  | 'calendar'
  | 'notifications'
  | 'views'

export const SCOPES = {
  tasks: ['tasks', 'task', 'dashboard', 'projects', 'project', 'prospect', 'search', 'calendar', 'notifications'],
  prospects: ['prospects', 'prospect', 'dashboard', 'search', 'invoices', 'invoice', 'calendar', 'notifications'],
  activities: ['prospect', 'prospects', 'dashboard'],
  followUps: ['follow-ups', 'prospect', 'prospects', 'dashboard', 'calendar', 'notifications'],
  projects: ['projects', 'project', 'dashboard', 'prospect', 'search', 'invoices', 'invoice', 'unbilled', 'calendar', 'notifications'],
  time: ['timer', 'time-entries', 'dashboard', 'tasks', 'task', 'projects', 'project', 'unbilled', 'invoices', 'notifications'],
  invoices: ['invoices', 'invoice', 'unbilled', 'time-entries', 'dashboard', 'calendar', 'notifications'],
  calendar: ['calendar', 'tasks', 'task', 'follow-ups', 'prospect', 'invoices', 'invoice', 'projects', 'project', 'dashboard', 'notifications'],
  knowledge: ['knowledge', 'knowledge-doc', 'ai'],
  memories: ['ai'],
} satisfies Record<string, Scope[] | string[]>
