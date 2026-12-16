import { daysInMonth, incomeGoal } from './income-goal';

describe('incomeGoal', () => {
  const base = { today: '2026-12-16', collected: 0, outstandingInvoices: [], openDeals: [] };

  it('is null without a positive target', () => {
    expect(incomeGoal({ ...base, target: null })).toBeNull();
    expect(incomeGoal({ ...base, target: 0 })).toBeNull();
  });

  it('counts invoices due by month end and weighted deals closing this month', () => {
    const g = incomeGoal({
      ...base,
      target: 10_000,
      collected: 4_000,
      outstandingInvoices: [
        { total: 2_000, dueDate: '2026-12-02' }, // overdue: still expected
        { total: 1_500, dueDate: '2026-12-31' },
        { total: 9_999, dueDate: '2027-01-05' }, // next month
      ],
      openDeals: [
        { value: 6_000, probability: 50, expectedCloseDate: '2026-12-20' },
        { value: 8_000, probability: 90, expectedCloseDate: null }, // unscheduled
        { value: 5_000, probability: 80, expectedCloseDate: '2027-02-01' },
      ],
    })!;
    expect(g).toMatchObject({ month: '2026-12', invoicedDue: 3_500, pipelineWeighted: 3_000, projected: 10_500, remaining: 6_000, status: 'on_track' });
    expect(g.progress).toBe(40);
    expect(g.daysLeft).toBe(16);
    expect(g.neededPerDay).toBe(375);
    expect(g.expectedProgress).toBeCloseTo(51.6, 1);
  });

  it('reports reached and behind', () => {
    expect(incomeGoal({ ...base, target: 1_000, collected: 1_200 })!.status).toBe('reached');
    const behind = incomeGoal({ ...base, target: 5_000, collected: 100, today: '2026-02-28' })!;
    expect(behind).toMatchObject({ status: 'behind', daysLeft: 1, neededPerDay: 4_900 });
  });

  it('knows month lengths', () => {
    expect(daysInMonth('2028-02')).toBe(29);
    expect(daysInMonth('2026-02')).toBe(28);
    expect(daysInMonth('2026-12')).toBe(31);
  });
});
