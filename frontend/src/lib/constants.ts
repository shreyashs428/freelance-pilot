import type {
  ActivityType,
  CorpusSourceType,
  EmailPurpose,
  FollowUpChannel,
  KnowledgeKind,
  ProjectStatus,
  ProspectSource,
  ProspectStage,
  TaskPriority,
  TaskStatus,
} from '@/types'

export const STATUS_META: Record<TaskStatus, { label: string; dot: string }> = {
  todo: { label: 'To do', dot: 'bg-zinc-400' },
  in_progress: { label: 'In progress', dot: 'bg-sky-500' },
  review: { label: 'Review', dot: 'bg-amber-500' },
  done: { label: 'Done', dot: 'bg-emerald-500' },
}

export const PRIORITY_META: Record<TaskPriority, { label: string; className: string; rank: number; dot: string }> = {
  urgent: { label: 'Urgent', className: 'bg-rose-500/12 text-rose-700 dark:text-rose-300 ring-rose-500/25', rank: 0, dot: 'bg-rose-500' },
  high: { label: 'High', className: 'bg-orange-500/12 text-orange-700 dark:text-orange-300 ring-orange-500/25', rank: 1, dot: 'bg-orange-500' },
  medium: { label: 'Medium', className: 'bg-sky-500/12 text-sky-700 dark:text-sky-300 ring-sky-500/25', rank: 2, dot: 'bg-sky-500' },
  low: { label: 'Low', className: 'bg-zinc-500/12 text-zinc-600 dark:text-zinc-300 ring-zinc-500/25', rank: 3, dot: 'bg-zinc-400' },
}

export const STAGE_META: Record<ProspectStage, { label: string; className: string; dot: string; hex: string }> = {
  lead: { label: 'Lead', className: 'bg-zinc-500/12 text-zinc-700 dark:text-zinc-300 ring-zinc-500/25', dot: 'bg-zinc-400', hex: '#a1a1aa' },
  contacted: { label: 'Contacted', className: 'bg-sky-500/12 text-sky-700 dark:text-sky-300 ring-sky-500/25', dot: 'bg-sky-500', hex: '#0ea5e9' },
  qualified: { label: 'Qualified', className: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 ring-indigo-500/25', dot: 'bg-indigo-500', hex: '#6366f1' },
  proposal: { label: 'Proposal', className: 'bg-violet-500/12 text-violet-700 dark:text-violet-300 ring-violet-500/25', dot: 'bg-violet-500', hex: '#8b5cf6' },
  negotiation: { label: 'Negotiation', className: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 ring-amber-500/25', dot: 'bg-amber-500', hex: '#f59e0b' },
  won: { label: 'Won', className: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-emerald-500/25', dot: 'bg-emerald-500', hex: '#10b981' },
  lost: { label: 'Lost', className: 'bg-rose-500/12 text-rose-700 dark:text-rose-300 ring-rose-500/25', dot: 'bg-rose-500', hex: '#f43f5e' },
}

/** Default win probability (%) of each stage, as the API applies it (backend `STAGE_PROBABILITY`). */
export const STAGE_PROBABILITY: Record<ProspectStage, number> = { lead: 10, contacted: 20, qualified: 40, proposal: 60, negotiation: 80, won: 100, lost: 0 }

export const SOURCE_LABELS: Record<ProspectSource, string> = {
  referral: 'Referral',
  upwork: 'Upwork',
  fiverr: 'Fiverr',
  linkedin: 'LinkedIn',
  cold_outreach: 'Cold outreach',
  website: 'Website',
  other: 'Other',
}

export const ACTIVITY_LABELS: Record<ActivityType, string> = {
  note: 'Note',
  call: 'Call',
  email: 'Email',
  meeting: 'Meeting',
  proposal: 'Proposal',
  stage_change: 'Stage change',
}

export const CHANNEL_LABELS: Record<FollowUpChannel, string> = {
  email: 'Email',
  call: 'Call',
  linkedin: 'LinkedIn',
  meeting: 'Meeting',
  other: 'Other',
}

export const PROJECT_STATUS_META: Record<ProjectStatus, { label: string; className: string }> = {
  planning: { label: 'Planning', className: 'bg-zinc-500/12 text-zinc-700 dark:text-zinc-300 ring-zinc-500/25' },
  active: { label: 'Active', className: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-emerald-500/25' },
  on_hold: { label: 'On hold', className: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 ring-amber-500/25' },
  completed: { label: 'Completed', className: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 ring-indigo-500/25' },
  cancelled: { label: 'Cancelled', className: 'bg-rose-500/12 text-rose-700 dark:text-rose-300 ring-rose-500/25' },
}

export const KIND_META: Record<KnowledgeKind, { label: string; className: string }> = {
  note: { label: 'Note', className: 'bg-zinc-500/12 text-zinc-700 dark:text-zinc-300 ring-zinc-500/25' },
  proposal: { label: 'Proposal', className: 'bg-violet-500/12 text-violet-700 dark:text-violet-300 ring-violet-500/25' },
  contract: { label: 'Contract', className: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 ring-amber-500/25' },
  case_study: { label: 'Case study', className: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-emerald-500/25' },
  template: { label: 'Template', className: 'bg-sky-500/12 text-sky-700 dark:text-sky-300 ring-sky-500/25' },
  meeting: { label: 'Meeting notes', className: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 ring-indigo-500/25' },
  other: { label: 'Other', className: 'bg-zinc-500/12 text-zinc-700 dark:text-zinc-300 ring-zinc-500/25' },
}

export const SOURCE_TYPE_LABELS: Record<CorpusSourceType, string> = {
  doc: 'Document',
  prospect: 'Prospect',
  activity: 'Activity',
  task: 'Task',
  project: 'Project',
}

export const EMAIL_PURPOSE_LABELS: Record<EmailPurpose, string> = {
  follow_up: 'Follow-up',
  proposal: 'Proposal',
  intro: 'Introduction',
  thank_you: 'Thank you',
  custom: 'Custom',
}

export const PROJECT_COLORS = ['#6366f1', '#8b5cf6', '#ec4899', '#f43f5e', '#f97316', '#eab308', '#10b981', '#14b8a6', '#0ea5e9', '#64748b']

export const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'INR', 'CHF', 'JPY', 'SEK', 'NZD', 'SGD', 'BRL', 'MXN', 'ZAR', 'AED', 'PKR', 'NGN', 'PLN']

/** Lead-score color scale (0-100). */
export function scoreTone(score: number) {
  if (score >= 75) return { text: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-500/12', ring: 'ring-emerald-500/30', stroke: '#10b981' }
  if (score >= 50) return { text: 'text-indigo-600 dark:text-indigo-300', bg: 'bg-indigo-500/12', ring: 'ring-indigo-500/30', stroke: '#6366f1' }
  if (score >= 30) return { text: 'text-amber-600 dark:text-amber-400', bg: 'bg-amber-500/12', ring: 'ring-amber-500/30', stroke: '#f59e0b' }
  return { text: 'text-rose-600 dark:text-rose-400', bg: 'bg-rose-500/12', ring: 'ring-rose-500/30', stroke: '#f43f5e' }
}

export const SUGGESTED_PROMPTS = [
  { title: 'Plan my day', prompt: 'Plan my day: what should I focus on today, in what order, and why?' },
  { title: 'Which deals are going cold?', prompt: 'Which deals are going cold? Show prospects I haven’t contacted recently and suggest next steps.' },
  { title: 'Draft a follow-up to my hottest lead', prompt: 'Draft a follow-up email to my hottest lead, using what we discussed last time.' },
  { title: 'What did I promise Acme last week?', prompt: 'What did I promise Acme last week? Check my notes, activities and documents.' },
]

/** Longest copilot message the API accepts (`POST /api/ai/chat`, after trimming). */
export const MAX_CHAT_MESSAGE_CHARS = 8000
