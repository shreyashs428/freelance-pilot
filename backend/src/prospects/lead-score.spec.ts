import { computeLeadScore, leadScoreBreakdown, median, LeadScoreInput, STAGE_WEIGHT } from './lead-score';

const NOW = new Date('2026-06-15T12:00:00.000Z');
const base: LeadScoreInput = {
  stage: 'qualified',
  value: 10_000,
  lastContactedAt: null,
  recentActivityCount: 0,
  hasUpcomingFollowUp: false,
  overdueFollowUps: 0,
  medianValue: 10_000,
};
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

describe('lead score', () => {
  it('won is 100 and lost is 0 regardless of signals', () => {
    expect(computeLeadScore({ ...base, stage: 'won', value: 0 }, NOW)).toBe(100);
    expect(computeLeadScore({ ...base, stage: 'lost', value: 1e6, lastContactedAt: daysAgo(0), recentActivityCount: 10 }, NOW)).toBe(0);
  });

  it('is deterministic for the same input', () => {
    const input = { ...base, lastContactedAt: daysAgo(3), recentActivityCount: 4 };
    expect(computeLeadScore(input, NOW)).toBe(computeLeadScore(input, NOW));
  });

  it('increases monotonically with stage', () => {
    const stages = ['lead', 'contacted', 'qualified', 'proposal', 'negotiation'] as const;
    const scores = stages.map((stage) => computeLeadScore({ ...base, stage }, NOW));
    for (let i = 1; i < scores.length; i++) expect(scores[i]).toBeGreaterThan(scores[i - 1]);
    expect(leadScoreBreakdown({ ...base, stage: 'negotiation' }, NOW).stage).toBe(STAGE_WEIGHT.negotiation);
  });

  it('scores a median-sized deal at 10 value points and log-scales around it', () => {
    expect(leadScoreBreakdown(base, NOW).value).toBe(10);
    expect(leadScoreBreakdown({ ...base, value: 20_000 }, NOW).value).toBeCloseTo(15);
    expect(leadScoreBreakdown({ ...base, value: 5_000 }, NOW).value).toBeCloseTo(5);
    expect(leadScoreBreakdown({ ...base, value: 1e9 }, NOW).value).toBe(20);
    expect(leadScoreBreakdown({ ...base, value: 1 }, NOW).value).toBe(0);
    expect(leadScoreBreakdown({ ...base, value: 0 }, NOW).value).toBe(0);
    expect(leadScoreBreakdown({ ...base, medianValue: null }, NOW).value).toBe(10);
  });

  it('decays engagement recency over time', () => {
    const fresh = leadScoreBreakdown({ ...base, lastContactedAt: daysAgo(0) }, NOW).recency;
    const twoWeeks = leadScoreBreakdown({ ...base, lastContactedAt: daysAgo(14) }, NOW).recency;
    const old = leadScoreBreakdown({ ...base, lastContactedAt: daysAgo(120) }, NOW).recency;
    expect(fresh).toBeCloseTo(25);
    expect(twoWeeks).toBeCloseTo(25 / Math.E);
    expect(old).toBeLessThan(0.1);
    expect(leadScoreBreakdown({ ...base, lastContactedAt: null }, NOW).recency).toBe(0);
  });

  it('rewards recent activity with a capped engagement bonus', () => {
    expect(leadScoreBreakdown({ ...base, recentActivityCount: 1 }, NOW).engagement).toBeCloseTo(5);
    expect(leadScoreBreakdown({ ...base, recentActivityCount: 3 }, NOW).engagement).toBeCloseTo(10);
    expect(leadScoreBreakdown({ ...base, recentActivityCount: 100 }, NOW).engagement).toBe(15);
  });

  it('adds 5 for an upcoming follow-up and subtracts up to 15 for overdue ones', () => {
    const plain = computeLeadScore(base, NOW);
    expect(computeLeadScore({ ...base, hasUpcomingFollowUp: true }, NOW)).toBe(plain + 5);
    expect(computeLeadScore({ ...base, overdueFollowUps: 1 }, NOW)).toBe(plain - 5);
    expect(leadScoreBreakdown({ ...base, overdueFollowUps: 10 }, NOW).overduePenalty).toBe(15);
  });

  it('stays within 0..99 for open deals', () => {
    const max = computeLeadScore(
      { ...base, stage: 'negotiation', value: 1e9, lastContactedAt: daysAgo(0), recentActivityCount: 50, hasUpcomingFollowUp: true },
      NOW,
    );
    expect(max).toBeLessThanOrEqual(99);
    const min = computeLeadScore({ ...base, stage: 'lead', value: 0, overdueFollowUps: 5 }, NOW);
    expect(min).toBe(0);
  });

  it('computes medians', () => {
    expect(median([])).toBeNull();
    expect(median([5])).toBe(5);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});
