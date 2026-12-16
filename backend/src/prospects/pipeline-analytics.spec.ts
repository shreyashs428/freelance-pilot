import { computePipelineAnalytics, parseStageChange, type AnalyticsProspect, type StageChange } from './pipeline-analytics';

const now = new Date('2026-12-16T12:00:00Z');
let n = 0;
function p(over: Partial<AnalyticsProspect>): AnalyticsProspect {
  n++;
  return {
    id: `p${n}`,
    name: `P${n}`,
    company: null,
    stage: 'lead',
    source: 'other',
    value: 1000,
    probability: 10,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    wonAt: null,
    stageChangedAt: null,
    expectedCloseDate: null,
    lastContactedAt: '2026-12-15T00:00:00Z',
    lostReason: null,
    hasUpcomingFollowUp: false,
    ...over,
  };
}

describe('parseStageChange', () => {
  it('reads the backend activity text', () => {
    expect(parseStageChange('Stage changed from Lead to Contacted')).toEqual({ from: 'lead', to: 'contacted' });
    expect(parseStageChange('Stage changed from Proposal to Lost — reason: price')).toEqual({ from: 'proposal', to: 'lost' });
    expect(parseStageChange('Stage changed from Lead to Banana')).toBeNull();
    expect(parseStageChange('Called them')).toBeNull();
  });
});

describe('computePipelineAnalytics', () => {
  const won = p({ id: 'won', stage: 'won', source: 'referral', value: 10000, probability: 100, createdAt: '2026-10-01T00:00:00Z', wonAt: '2026-12-05T10:00:00Z' });
  const lost = p({ id: 'lost', stage: 'lost', source: 'upwork', value: 4000, probability: 0, lostReason: 'Too expensive.' });
  const lost2 = p({ id: 'lost2', stage: 'lost', source: 'upwork', value: 2000, probability: 0, lostReason: 'too expensive' });
  const neg = p({ id: 'neg', stage: 'negotiation', source: 'referral', value: 20000, probability: 80, expectedCloseDate: '2027-01-20', stageChangedAt: '2026-12-01T00:00:00Z' });
  const prop = p({ id: 'prop', stage: 'proposal', value: 5000, probability: 60, expectedCloseDate: '2026-12-10', stageChangedAt: '2026-12-02T00:00:00Z' });
  const lead = p({ id: 'lead', stage: 'lead', value: 3000, probability: 10 });
  const old = p({ id: 'old', stage: 'won', value: 999, probability: 100, createdAt: '2024-01-01T00:00:00Z', wonAt: '2024-03-01T00:00:00Z' });
  const changes: StageChange[] = [
    { prospectId: 'won', from: 'lead', to: 'qualified', at: '2026-10-11T00:00:00Z' },
    { prospectId: 'won', from: 'qualified', to: 'proposal', at: '2026-11-10T00:00:00Z' },
    { prospectId: 'won', from: 'proposal', to: 'won', at: '2026-12-05T10:00:00Z' },
    { prospectId: 'lost', from: 'lead', to: 'proposal', at: '2026-11-11T00:00:00Z' },
    { prospectId: 'lost', from: 'proposal', to: 'lost', at: '2026-11-21T00:00:00Z' },
    { prospectId: 'neg', from: 'lead', to: 'negotiation', at: '2026-12-01T00:00:00Z' },
    { prospectId: 'prop', from: 'lead', to: 'proposal', at: '2026-12-02T00:00:00Z' },
  ];
  const a = computePipelineAnalytics({ prospects: [won, lost, lost2, neg, prop, lead, old], changes, now, tz: 'UTC', months: 12 });

  it('summarises open pipeline, win rate, deal size and cycle', () => {
    expect(a.from).toBe('2026-01-01');
    expect(a.summary).toMatchObject({ openDeals: 3, pipelineValue: 28000, weightedValue: 19300, won: 1, lost: 2, winRate: 33.3, wonValue: 10000, avgDealSize: 10000 });
    expect(a.summary.avgCycleDays).toBeCloseTo(65.4, 1);
  });

  it('builds a cumulative funnel with step conversion', () => {
    const byStage = Object.fromEntries(a.funnel.map((f) => [f.stage, f]));
    expect(byStage.lead.reached).toBe(6); // old (2024) is outside the cohort
    expect(byStage.qualified.reached).toBe(4); // won, lost (proposal), neg, prop
    expect(byStage.proposal.reached).toBe(4);
    expect(byStage.negotiation.reached).toBe(2); // neg, won (won implies every stage)
    expect(byStage.won.reached).toBe(1);
    expect(byStage.won.conversion).toBe(50);
    expect(byStage.lead.conversion).toBeNull();
  });

  it('measures days spent in each stage from completed stays', () => {
    const v = Object.fromEntries(a.velocity.map((s) => [s.stage, s]));
    expect(v.qualified).toMatchObject({ avgDays: 30, samples: 1 });
    expect(v.proposal.samples).toBe(2); // won: 25.4 days, lost: 10 days
    expect(v.proposal.avgDays).toBeCloseTo(17.7, 1);
    expect(v.negotiation).toMatchObject({ openDeals: 1, samples: 0, avgDays: null });
    expect(v.negotiation.openAvgDays).toBe(15.5);
  });

  it('computes win rate by source', () => {
    const s = Object.fromEntries(a.bySource.map((x) => [x.source, x]));
    expect(s.referral).toMatchObject({ deals: 2, won: 1, open: 1, winRate: 100, wonValue: 10000, pipelineValue: 20000 });
    expect(s.upwork).toMatchObject({ deals: 2, lost: 2, winRate: 0 });
    expect(a.bySource[0].source).toBe('referral');
  });

  it('forecasts weighted revenue by close month, rolling overdue deals into this month', () => {
    expect(a.forecast.months.map((m) => m.month)).toEqual(['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05']);
    expect(a.forecast.months[0]).toMatchObject({ won: 10000, weighted: 3000, bestCase: 5000, deals: 1, overdueDeals: 1 });
    expect(a.forecast.months[1]).toMatchObject({ weighted: 16000, bestCase: 20000, deals: 1 });
    expect(a.forecast.unscheduled).toEqual({ deals: 1, value: 3000, weighted: 300 });
    expect(a.summary.weightedNext90Days).toBe(19000);
  });

  it('groups lost reasons case-insensitively and lists stale deals by severity', () => {
    expect(a.lostReasons).toEqual([{ reason: 'Too expensive', count: 2, value: 6000 }]);
    expect(a.staleDeals.map((d) => [d.id, d.reason])).toEqual([['prop', 'close_date_passed']]);
    expect(a.summary.staleCount).toBe(1);
  });

  it('handles an empty account', () => {
    const e = computePipelineAnalytics({ prospects: [], changes: [], now, tz: 'UTC', months: 6 });
    expect(e.summary).toMatchObject({ openDeals: 0, winRate: null, avgDealSize: null, avgCycleDays: null });
    expect(e.funnel.every((f) => f.reached === 0)).toBe(true);
    expect(e.bySource).toEqual([]);
  });

  it('starts the look-back window at local midnight on the 1st, not UTC midnight (Round 7)', () => {
    // 1 month back from Dec 16 = December. 03:00 on Dec 1 in Kolkata is still Nov 30 in UTC;
    // 20:00 on Nov 30 in New York is already Dec 1 in UTC.
    const kolkataDec = p({ id: 'k-dec', createdAt: '2026-11-30T21:30:00Z' });
    const k = computePipelineAnalytics({ prospects: [kolkataDec], changes: [], now, tz: 'Asia/Kolkata', months: 1 });
    expect(k.funnel[0].reached).toBe(1);
    const nyNov = p({ id: 'ny-nov', createdAt: '2026-12-01T01:00:00Z' });
    const ny = computePipelineAnalytics({ prospects: [nyNov], changes: [], now, tz: 'America/New_York', months: 1 });
    expect(ny.funnel[0].reached).toBe(0);
  });
});

