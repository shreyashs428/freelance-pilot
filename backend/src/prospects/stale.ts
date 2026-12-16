import { ACTIVE_STAGES, type ProspectStage } from '../common/enums';

/**
 * Stale-deal detection (pure, deterministic).
 *
 * An open deal is stale when, in order of precedence:
 *   1. `close_date_passed` — its expected close date is before today (user's timezone);
 *   2. `no_contact`        — nobody touched it for longer than the stage allows (below) and no
 *                            follow-up is scheduled in the future;
 *   3. `stuck_in_stage`    — it has sat in the same stage for longer than STUCK_DAYS.
 *
 * Later stages go cold faster: a deal in negotiation that is silent for a week is at risk,
 * a fresh lead is not.
 */
export const NO_CONTACT_DAYS: Record<Exclude<ProspectStage, 'won' | 'lost'>, number> = {
  lead: 14,
  contacted: 10,
  qualified: 14,
  proposal: 10,
  negotiation: 7,
};

export const STUCK_DAYS: Record<Exclude<ProspectStage, 'won' | 'lost'>, number> = {
  lead: 45,
  contacted: 30,
  qualified: 30,
  proposal: 30,
  negotiation: 30,
};

export type StaleReason = 'close_date_passed' | 'no_contact' | 'stuck_in_stage';

export interface StaleInfo {
  reason: StaleReason;
  /** Days past the close date / since last contact / in the stage. */
  days: number;
  label: string;
}

export interface StaleInput {
  stage: ProspectStage;
  createdAt: string;
  lastContactedAt: string | null;
  stageChangedAt: string | null;
  expectedCloseDate: string | null;
  hasUpcomingFollowUp: boolean;
}

const DAY = 86_400_000;

export const daysBetween = (fromIso: string, to: Date): number => Math.max(0, Math.floor((to.getTime() - new Date(fromIso).getTime()) / DAY));

/** Whole days from `a` to `b` (YYYY-MM-DD). */
export const dateDiff = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function detectStale(p: StaleInput, now: Date, today: string): StaleInfo | null {
  if (!ACTIVE_STAGES.includes(p.stage)) return null;
  const stage = p.stage as keyof typeof NO_CONTACT_DAYS;
  if (p.expectedCloseDate && p.expectedCloseDate < today) {
    const days = dateDiff(p.expectedCloseDate, today);
    return { reason: 'close_date_passed', days, label: `Close date passed ${plural(days, 'day')} ago` };
  }
  const contactDays = daysBetween(p.lastContactedAt ?? p.createdAt, now);
  if (!p.hasUpcomingFollowUp && contactDays > NO_CONTACT_DAYS[stage]) {
    return { reason: 'no_contact', days: contactDays, label: p.lastContactedAt ? `No contact for ${plural(contactDays, 'day')}` : `Never contacted (${plural(contactDays, 'day')} old)` };
  }
  const inStage = daysBetween(p.stageChangedAt ?? p.createdAt, now);
  if (inStage > STUCK_DAYS[stage]) return { reason: 'stuck_in_stage', days: inStage, label: `In ${stage} for ${plural(inStage, 'day')}` };
  return null;
}
