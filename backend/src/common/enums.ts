export const TASK_STATUSES = ['todo', 'in_progress', 'review', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const PROSPECT_STAGES = ['lead', 'contacted', 'qualified', 'proposal', 'negotiation', 'won', 'lost'] as const;
export type ProspectStage = (typeof PROSPECT_STAGES)[number];

export const PROSPECT_SOURCES = ['referral', 'upwork', 'fiverr', 'linkedin', 'cold_outreach', 'website', 'other'] as const;
export type ProspectSource = (typeof PROSPECT_SOURCES)[number];

export const ACTIVITY_TYPES = ['note', 'call', 'email', 'meeting', 'proposal', 'stage_change'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

/** Activity types that count as contact with the prospect (update `lastContactedAt`). */
export const CONTACT_ACTIVITY_TYPES: readonly ActivityType[] = ['call', 'email', 'meeting', 'proposal'];

export const FOLLOW_UP_CHANNELS = ['email', 'call', 'linkedin', 'meeting', 'other'] as const;
export type FollowUpChannel = (typeof FOLLOW_UP_CHANNELS)[number];

export const PROJECT_STATUSES = ['planning', 'active', 'on_hold', 'completed', 'cancelled'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const KNOWLEDGE_KINDS = ['note', 'proposal', 'contract', 'case_study', 'template', 'meeting', 'other'] as const;
export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number];

export const CORPUS_SOURCE_TYPES = ['doc', 'prospect', 'activity', 'task', 'project'] as const;
export type CorpusSourceType = (typeof CORPUS_SOURCE_TYPES)[number];

export const EMAIL_PURPOSES = ['follow_up', 'proposal', 'intro', 'thank_you', 'custom'] as const;
export type EmailPurpose = (typeof EMAIL_PURPOSES)[number];

/** Default win probability (%) for each pipeline stage. */
export const STAGE_PROBABILITY: Record<ProspectStage, number> = {
  lead: 10,
  contacted: 20,
  qualified: 40,
  proposal: 60,
  negotiation: 80,
  won: 100,
  lost: 0,
};

export const ACTIVE_STAGES: readonly ProspectStage[] = ['lead', 'contacted', 'qualified', 'proposal', 'negotiation'];

/** Stored invoice states. `overdue` is derived (sent and past its due date) and only appears in views. */
export const INVOICE_STATUSES = ['draft', 'sent', 'paid'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export type InvoiceViewStatus = InvoiceStatus | 'overdue';

/** `outstanding` = sent, overdue included. */
export const INVOICE_FILTERS = ['draft', 'sent', 'overdue', 'paid', 'outstanding'] as const;
export type InvoiceFilter = (typeof INVOICE_FILTERS)[number];
