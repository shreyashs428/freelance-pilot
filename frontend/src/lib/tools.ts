import { SCOPES, type QueryScope } from '@/lib/query-keys'

interface ToolMeta {
  /** Shown while the tool runs. */
  pending: string
  /** Shown when it succeeded. */
  done: string
  /** Query scopes to invalidate after a successful run. */
  invalidates?: readonly QueryScope[]
  icon: 'read' | 'write' | 'danger' | 'ai' | 'search' | 'timer' | 'memory' | 'plan'
  /** Not listed as a tool step (rendered elsewhere, e.g. the plan card). */
  hidden?: boolean
}

const read = (pending: string, done: string): ToolMeta => ({ pending, done, icon: 'read' })

export const TOOL_META: Record<string, ToolMeta> = {
  get_dashboard: read('Checking your dashboard', 'Checked your dashboard'),
  list_tasks: read('Looking through your tasks', 'Looked through your tasks'),
  get_task: read('Opening a task', 'Opened a task'),
  list_prospects: read('Reviewing your pipeline', 'Reviewed your pipeline'),
  get_prospect: read('Opening a prospect', 'Opened a prospect'),
  list_follow_ups: read('Checking follow-ups', 'Checked follow-ups'),
  get_agenda: read('Reading your calendar', 'Read your calendar'),
  get_notifications: read('Checking alerts', 'Checked alerts'),
  list_projects: read('Looking at your projects', 'Looked at your projects'),
  list_time_entries: read('Reading your time log', 'Read your time log'),
  get_receivables: read('Checking who owes you money', 'Checked who owes you money'),
  list_invoices: read('Looking through your invoices', 'Looked through your invoices'),
  get_invoice: read('Opening an invoice', 'Opened an invoice'),
  get_unbilled_time: read('Finding unbilled time', 'Found unbilled time'),
  get_next_actions: read('Working out your next best actions', 'Worked out your next best actions'),
  get_pipeline_analytics: read('Analysing your pipeline', 'Analysed your pipeline'),
  find_duplicate_prospects: read('Looking for duplicate prospects', 'Looked for duplicate prospects'),
  get_timesheet: read('Building your timesheet', 'Built your timesheet'),
  list_templates: read('Looking through your templates', 'Looked through your templates'),
  render_template: read('Filling in a template', 'Filled in a template'),
  list_memories: { pending: 'Checking what I remember', done: 'Checked what I remember', icon: 'memory' },
  search: { pending: 'Searching your workspace', done: 'Searched your workspace', icon: 'search' },
  search_knowledge: { pending: 'Searching your knowledge base', done: 'Searched your knowledge base', icon: 'search' },

  create_task: { pending: 'Creating a task', done: 'Created a task', invalidates: SCOPES.tasks, icon: 'write' },
  update_task: { pending: 'Updating a task', done: 'Updated a task', invalidates: SCOPES.tasks, icon: 'write' },
  complete_task: { pending: 'Completing a task', done: 'Completed a task', invalidates: SCOPES.tasks, icon: 'write' },
  create_subtasks: { pending: 'Adding subtasks', done: 'Added subtasks', invalidates: SCOPES.tasks, icon: 'write' },
  create_prospect: { pending: 'Adding a prospect', done: 'Added a prospect', invalidates: SCOPES.prospects, icon: 'write' },
  update_prospect: { pending: 'Updating a prospect', done: 'Updated a prospect', invalidates: SCOPES.prospects, icon: 'write' },
  move_prospect_stage: {
    pending: 'Moving a deal',
    done: 'Moved a deal to a new stage',
    invalidates: [...SCOPES.prospects, ...SCOPES.activities],
    icon: 'write',
  },
  log_activity: { pending: 'Logging an activity', done: 'Logged an activity', invalidates: SCOPES.activities, icon: 'write' },
  schedule_follow_up: {
    pending: 'Scheduling a follow-up',
    done: 'Scheduled a follow-up',
    invalidates: SCOPES.followUps,
    icon: 'write',
  },
  complete_follow_up: {
    pending: 'Completing a follow-up',
    done: 'Completed a follow-up',
    invalidates: SCOPES.followUps,
    icon: 'write',
  },
  create_project: { pending: 'Creating a project', done: 'Created a project', invalidates: SCOPES.projects, icon: 'write' },
  update_project: { pending: 'Updating a project', done: 'Updated a project', invalidates: SCOPES.projects, icon: 'write' },
  start_timer: { pending: 'Starting a timer', done: 'Started a timer', invalidates: SCOPES.time, icon: 'timer' },
  stop_timer: { pending: 'Stopping the timer', done: 'Stopped the timer', invalidates: SCOPES.time, icon: 'timer' },
  log_time: { pending: 'Logging time', done: 'Logged time', invalidates: SCOPES.time, icon: 'timer' },
  create_invoice: { pending: 'Drafting an invoice', done: 'Drafted an invoice', invalidates: SCOPES.invoices, icon: 'write' },
  update_invoice_status: { pending: 'Updating an invoice', done: 'Updated an invoice', invalidates: SCOPES.invoices, icon: 'write' },

  delete_task: { pending: 'Deleting a task', done: 'Deleted a task', invalidates: SCOPES.tasks, icon: 'danger' },
  delete_prospect: { pending: 'Deleting a prospect', done: 'Deleted a prospect', invalidates: SCOPES.prospects, icon: 'danger' },
  delete_project: { pending: 'Deleting a project', done: 'Deleted a project', invalidates: SCOPES.projects, icon: 'danger' },
  delete_invoice: { pending: 'Deleting a draft invoice', done: 'Deleted a draft invoice', invalidates: SCOPES.invoices, icon: 'danger' },
  bulk_update_tasks: { pending: 'Updating tasks', done: 'Updated tasks', invalidates: SCOPES.tasks, icon: 'danger' },
  // A merge moves the duplicate's activities, follow-ups, tasks, projects, invoices and docs, then deletes it.
  merge_prospects: { pending: 'Merging two prospects', done: 'Merged two prospects', invalidates: SCOPES.merge, icon: 'danger' },
  reschedule_item: { pending: 'Rescheduling', done: 'Rescheduled', invalidates: SCOPES.calendar, icon: 'write' },

  remember: { pending: 'Saving to memory', done: 'Saved to memory', invalidates: SCOPES.memories, icon: 'memory' },
  forget_memory: { pending: 'Updating my memory', done: 'Forgot a memory', invalidates: SCOPES.memories, icon: 'memory' },
  update_plan: { pending: 'Planning the steps', done: 'Updated the plan', icon: 'plan', hidden: true },

  draft_email: { pending: 'Drafting an email', done: 'Drafted an email', icon: 'ai' },
  plan_day: { pending: 'Planning your day', done: 'Planned your day', icon: 'ai' },
  generate_proposal: { pending: 'Gathering material for a proposal', done: 'Gathered material for a proposal', icon: 'ai' },
}

function humanize(name: string) {
  const s = name.replace(/_/g, ' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export function toolLabel(name: string, state: 'pending' | 'ok' | 'error') {
  const meta = TOOL_META[name]
  if (!meta) return state === 'pending' ? `Running ${humanize(name).toLowerCase()}` : humanize(name)
  if (state === 'error') return `Couldn’t finish: ${meta.pending.charAt(0).toLowerCase()}${meta.pending.slice(1)}`
  return state === 'pending' ? meta.pending : meta.done
}

export function toolInvalidations(name: string): readonly QueryScope[] {
  return TOOL_META[name]?.invalidates ?? []
}

export function toolIcon(name: string): ToolMeta['icon'] {
  return TOOL_META[name]?.icon ?? 'read'
}

export function isHiddenTool(name: string): boolean {
  return TOOL_META[name]?.hidden === true
}
