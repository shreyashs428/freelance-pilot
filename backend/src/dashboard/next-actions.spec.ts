import { computeNextActions, type NextActionInput } from './next-actions';

const base = (over: Partial<NextActionInput> = {}): NextActionInput => ({
  today: '2026-12-16',
  nowIso: '2026-12-16T12:00:00.000Z',
  currency: 'USD',
  invoices: [],
  followUps: [],
  tasks: [],
  prospects: [],
  unbilled: [],
  runningTimer: null,
  projects: [],
  ...over,
});

describe('computeNextActions', () => {
  it('returns nothing for an empty workspace', () => {
    expect(computeNextActions(base())).toEqual([]);
  });

  it('ranks a forgotten timer and overdue money above routine work', () => {
    const items = computeNextActions(
      base({
        runningTimer: { id: 'te1', description: null, startedAt: '2026-12-16T05:00:00.000Z', taskTitle: 'Logo', projectName: null },
        invoices: [{ id: 'i1', number: 'INV-2026-0003', status: 'overdue', clientName: 'Acme', amountDue: 2400, total: 2400, daysOverdue: 12, createdAt: '2026-11-01T00:00:00Z' }],
        tasks: [{ id: 't1', title: 'Low thing', status: 'todo', priority: 'low', dueDate: '2026-12-15', projectName: null }],
      }),
    );
    expect(items.map((i) => i.kind)).toEqual(['stop_long_timer', 'chase_invoice', 'overdue_task']);
    expect(items[0]).toMatchObject({ priority: 'high', href: '/time', entity: { type: 'time_entry', id: 'te1' } });
    expect(items[1].reason).toBe('2,400 USD is 12 days overdue.');
    expect(items[1].prompt).toContain('INV-2026-0003');
    expect(items[2].priority).toBe('medium');
    expect(items[2]).toMatchObject({ href: '/tasks?task=t1', entity: { type: 'task', id: 't1' } });
  });

  it('ignores a short-running timer, fresh drafts and small recent unbilled time', () => {
    const items = computeNextActions(
      base({
        runningTimer: { id: 'te1', description: 'call', startedAt: '2026-12-16T11:00:00.000Z', taskTitle: null, projectName: null },
        invoices: [{ id: 'i1', number: 'INV-1', status: 'draft', clientName: 'A', amountDue: 100, total: 100, daysOverdue: 0, createdAt: '2026-12-16T09:00:00Z' }],
        unbilled: [{ projectId: 'p1', projectName: 'Site', prospectName: null, minutes: 60, amount: 90, oldestStartedAt: '2026-12-14T09:00:00Z' }],
      }),
    );
    expect(items).toEqual([]);
  });

  it('flags cold deals in late stages only when nothing is scheduled', () => {
    const prospect = { id: 'p1', name: 'Jane', company: 'Globex', stage: 'proposal', value: 6000, lastContactedAt: '2026-11-20T10:00:00Z', createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-11-20T10:00:00Z', hasPendingFollowUp: false };
    const items = computeNextActions(base({ prospects: [prospect, { ...prospect, id: 'p2', stage: 'lead' }, { ...prospect, id: 'p3', hasPendingFollowUp: true }] }));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'revive_cold_deal', title: 'Re-engage Jane (Globex)', href: '/prospects/p1' });
    expect(items[0].reason).toContain('26 days');
  });

  it('keeps one action per entity and respects the limit', () => {
    const items = computeNextActions(
      base({
        followUps: [
          { id: 'f1', prospectId: 'p1', prospectName: 'Jane', title: 'Send deck', dueAt: '2026-12-10T09:00:00Z' },
          { id: 'f2', prospectId: 'p1', prospectName: 'Jane', title: 'Call', dueAt: '2026-12-15T09:00:00Z' },
        ],
        tasks: Array.from({ length: 6 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}`, status: 'todo', priority: i === 0 ? 'urgent' : 'medium', dueDate: '2026-12-10', projectName: null })),
      }),
      3,
    );
    expect(items).toHaveLength(3);
    expect(items.filter((i) => i.entity?.id === 'p1')).toHaveLength(1);
    expect(items[0].id).toBe('overdue_task:t0'); // urgent + 6 days late
  });

  it('suggests planning the finish of an active project due soon with open tasks', () => {
    const items = computeNextActions(base({ projects: [{ id: 'pr1', name: 'Website', status: 'active', dueDate: '2026-12-18', openTaskCount: 4 }, { id: 'pr2', name: 'Later', status: 'active', dueDate: '2027-02-01', openTaskCount: 4 }] }));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'project_deadline', reason: 'Due in 2 days with 4 open tasks.' });
  });

  it('bills large or old unbilled time', () => {
    const items = computeNextActions(base({ unbilled: [{ projectId: null, projectName: null, prospectName: 'Acme', minutes: 90, amount: 50, oldestStartedAt: '2026-11-01T09:00:00Z' }] }));
    expect(items[0]).toMatchObject({ kind: 'bill_unbilled_time', title: 'Invoice 1h 30m on Acme', entity: null, href: '/invoices' });
  });

  it('asks to update a passed close date, keeping one action per deal', () => {
    const prospect = { id: 'p1', name: 'Noah', company: 'Brightpath', stage: 'proposal', value: 11000, lastContactedAt: '2026-12-10T00:00:00Z', createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z', hasPendingFollowUp: false };
    const items = computeNextActions(base({ prospects: [{ ...prospect, expectedCloseDate: '2026-12-13' }, { ...prospect, id: 'p2', stage: 'won', expectedCloseDate: '2026-12-01' }, { ...prospect, id: 'p3', expectedCloseDate: '2026-12-16', lastContactedAt: '2026-12-15T00:00:00Z' }] }));
    expect(items.map((i) => i.id)).toEqual(['update_close_date:p1']);
    expect(items[0]).toMatchObject({ title: 'Update the close date for Noah (Brightpath)', reason: 'Expected to close 3 days ago and still in proposal; your forecast counts it this month.', score: 62 });
  });

  it('writes amounts with their cents and in the invoice\'s own currency (round 8)', () => {
    const items = computeNextActions(
      base({
        currency: 'EUR',
        invoices: [{ id: 'i1', number: 'INV-2026-0004', status: 'overdue', clientName: 'Acme', amountDue: 1234.5, total: 1234.5, daysOverdue: 3, createdAt: '2026-11-01T00:00:00Z', currency: 'USD' }],
      }),
    );
    expect(items[0].reason).toBe('1,234.50 USD is 3 days overdue.');
  });
});
