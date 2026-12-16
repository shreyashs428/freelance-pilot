import { detectStale } from './stale';

describe('detectStale', () => {
  const now = new Date('2026-12-16T12:00:00Z');
  const today = '2026-12-16';
  const base = { stage: 'proposal' as const, createdAt: '2026-12-01T00:00:00Z', lastContactedAt: '2026-12-14T00:00:00Z', stageChangedAt: '2026-12-10T00:00:00Z', expectedCloseDate: null, hasUpcomingFollowUp: false };

  it('is null for healthy, won and lost deals', () => {
    expect(detectStale(base, now, today)).toBeNull();
    expect(detectStale({ ...base, stage: 'won', expectedCloseDate: '2026-01-01' }, now, today)).toBeNull();
    expect(detectStale({ ...base, stage: 'lost', lastContactedAt: null }, now, today)).toBeNull();
  });

  it('flags a passed close date first', () => {
    expect(detectStale({ ...base, expectedCloseDate: '2026-12-11', lastContactedAt: '2026-10-01T00:00:00Z' }, now, today)).toEqual({ reason: 'close_date_passed', days: 5, label: 'Close date passed 5 days ago' });
    expect(detectStale({ ...base, expectedCloseDate: today }, now, today)).toBeNull();
  });

  it('flags silence with stage-specific thresholds unless a follow-up is scheduled', () => {
    expect(detectStale({ ...base, stage: 'negotiation', lastContactedAt: '2026-12-08T11:00:00Z' }, now, today)).toMatchObject({ reason: 'no_contact', days: 8 });
    expect(detectStale({ ...base, stage: 'lead', lastContactedAt: '2026-12-08T11:00:00Z' }, now, today)).toBeNull();
    expect(detectStale({ ...base, lastContactedAt: '2026-11-01T00:00:00Z', hasUpcomingFollowUp: true }, now, today)).toBeNull();
    expect(detectStale({ ...base, stage: 'lead', createdAt: '2026-11-20T00:00:00Z', lastContactedAt: null, stageChangedAt: null }, now, today)).toMatchObject({ reason: 'no_contact', label: 'Never contacted (26 days old)' });
  });

  it('flags deals stuck in a stage', () => {
    expect(detectStale({ ...base, stageChangedAt: '2026-11-01T00:00:00Z' }, now, today)).toEqual({ reason: 'stuck_in_stage', days: 45, label: 'In proposal for 45 days' });
  });
});
