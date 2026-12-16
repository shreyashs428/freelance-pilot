import type { ProspectStage } from '../common/enums';

/**
 * Deterministic lead score (0–100).
 *
 *   won  → 100            lost → 0
 *   otherwise score = clamp(0, 99, round(
 *       stage weight            lead 5 · contacted 12 · qualified 20 · proposal 28 · negotiation 35
 *     + deal value   (0–20)    10 + 5·log2(value / median), clamped; value 0 → 0; no median → 10
 *     + recency      (0–25)    25 · e^(−daysSinceLastContact / 14); never contacted → 0
 *     + engagement   (0–15)    min(15, 5·log2(1 + activities in the last 30 days)), stage changes excluded
 *     + follow-up    (+5)      a pending follow-up is scheduled in the future
 *     − overdue      (0–15)    5 per overdue pending follow-up, at most 15
 *   ))
 *
 * `median` is the median deal value of the user's non-lost prospects with a value > 0, so a
 * deal is judged against the freelancer's own typical deal size.
 */
export const STAGE_WEIGHT: Record<Exclude<ProspectStage, 'won' | 'lost'>, number> = {
  lead: 5,
  contacted: 12,
  qualified: 20,
  proposal: 28,
  negotiation: 35,
};

export interface LeadScoreInput {
  stage: ProspectStage;
  value: number;
  lastContactedAt: string | null;
  /** Activities (excluding stage changes) in the last 30 days. */
  recentActivityCount: number;
  hasUpcomingFollowUp: boolean;
  overdueFollowUps: number;
  /** Median deal value across the user's prospects (null when unknown). */
  medianValue: number | null;
}

export interface LeadScoreBreakdown {
  stage: number;
  value: number;
  recency: number;
  engagement: number;
  followUp: number;
  overduePenalty: number;
  total: number;
}

const clamp = (min: number, max: number, n: number) => Math.min(max, Math.max(min, n));
const DAY_MS = 86_400_000;

export function leadScoreBreakdown(input: LeadScoreInput, now: Date = new Date()): LeadScoreBreakdown {
  if (input.stage === 'won' || input.stage === 'lost') {
    const total = input.stage === 'won' ? 100 : 0;
    return { stage: total, value: 0, recency: 0, engagement: 0, followUp: 0, overduePenalty: 0, total };
  }
  const stage = STAGE_WEIGHT[input.stage] ?? 0;

  let value = 0;
  const v = Number(input.value) || 0;
  if (v > 0) {
    const median = input.medianValue && input.medianValue > 0 ? input.medianValue : null;
    value = median ? clamp(0, 20, 10 + 5 * Math.log2(v / median)) : 10;
  }

  let recency = 0;
  if (input.lastContactedAt) {
    const days = Math.max(0, (now.getTime() - new Date(input.lastContactedAt).getTime()) / DAY_MS);
    if (Number.isFinite(days)) recency = 25 * Math.exp(-days / 14);
  }

  const engagement = Math.min(15, 5 * Math.log2(1 + Math.max(0, input.recentActivityCount)));
  const followUp = input.hasUpcomingFollowUp ? 5 : 0;
  const overduePenalty = Math.min(15, 5 * Math.max(0, input.overdueFollowUps));
  const total = clamp(0, 99, Math.round(stage + value + recency + engagement + followUp - overduePenalty));
  return { stage, value, recency, engagement, followUp, overduePenalty, total };
}

export function computeLeadScore(input: LeadScoreInput, now: Date = new Date()): number {
  return leadScoreBreakdown(input, now).total;
}

export function median(values: number[]): number | null {
  const v = values.filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}
