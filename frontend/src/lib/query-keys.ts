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

/**
 * What each kind of write must refresh. Besides the entity's own lists and details this covers every
 * cached view that embeds it: names copied onto other rows (`Task.projectName`, `TimeEntry.taskTitle`,
 * `FollowUp.prospectName` …) and records the backend changes as a side effect (deleting a prospect
 * deletes its follow-ups and unlinks its tasks, projects and docs; deleting a task unlinks its time).
 */
/** A top-level scope (`'tasks'`) or a key prefix (`['ai', 'rag']`) to invalidate. */
export type QueryScope = string | readonly string[]

export const SCOPES = {
  tasks: ['tasks', 'task', 'dashboard', 'projects', 'project', 'prospect', 'search', 'calendar', 'notifications', 'time-entries', 'timer', 'unbilled'],
  prospects: [
    'prospects',
    'prospect',
    'dashboard',
    'search',
    'invoices',
    'invoice',
    'calendar',
    'notifications',
    'follow-ups',
    'tasks',
    'task',
    'projects',
    'project',
    'unbilled',
    'knowledge',
    'knowledge-doc',
  ],
  activities: ['prospect', 'prospects', 'dashboard'],
  followUps: ['follow-ups', 'prospect', 'prospects', 'dashboard', 'calendar', 'notifications'],
  projects: [
    'projects',
    'project',
    'dashboard',
    'prospect',
    'search',
    'invoices',
    'invoice',
    'unbilled',
    'calendar',
    'notifications',
    'tasks',
    'task',
    'time-entries',
    'timer',
    'knowledge',
    'knowledge-doc',
  ],
  time: ['timer', 'time-entries', 'dashboard', 'tasks', 'task', 'projects', 'project', 'unbilled', 'invoices', 'notifications'],
  invoices: ['invoices', 'invoice', 'unbilled', 'time-entries', 'dashboard', 'calendar', 'notifications'],
  calendar: ['calendar', 'tasks', 'task', 'follow-ups', 'prospect', 'invoices', 'invoice', 'projects', 'project', 'dashboard', 'notifications'],
  /** Merging moves the duplicate's history, follow-ups, tasks, projects, invoices and docs, then deletes it. */
  merge: [
    'prospects',
    'prospect',
    'dashboard',
    'search',
    'invoices',
    'invoice',
    'calendar',
    'notifications',
    'follow-ups',
    'tasks',
    'task',
    'projects',
    'project',
    'unbilled',
    'knowledge',
    'knowledge-doc',
  ],
  // Only the index stats under `ai`: the whole `ai` scope also holds the daily briefing (a rate-limited model
  // call that refetching would regenerate), the AI status and the conversation list.
  knowledge: ['knowledge', 'knowledge-doc', ['ai', 'rag']],
  memories: [['ai', 'memories']],
} satisfies Record<string, readonly QueryScope[]>
