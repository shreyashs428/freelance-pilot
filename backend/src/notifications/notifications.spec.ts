import { buildNotifications, type NotificationInput } from './notifications';
import { cleanFilters } from '../views/views.service';

const base = (over: Partial<NotificationInput> = {}): NotificationInput => ({
  today: '2026-12-16',
  nowIso: '2026-12-16T12:00:00.000Z',
  startOf: (d) => `${d}T00:00:00.000Z`,
  currency: 'USD',
  tasks: [],
  followUps: [],
  invoices: [],
  runningTimer: null,
  projects: [],
  ...over,
});

describe('notification rules', () => {
  it('flags overdue and due-today tasks with date-stamped keys', () => {
    const items = buildNotifications(
      base({
        tasks: [
          { id: 't1', title: 'Old', dueDate: '2026-12-14', projectName: 'Site' },
          { id: 't2', title: 'Today', dueDate: '2026-12-16', projectName: null },
          { id: 't3', title: 'Later', dueDate: '2026-12-20', projectName: null },
          { id: 't4', title: 'Undated', dueDate: null, projectName: null },
        ],
      }),
    );
    expect(items.map((i) => i.id)).toEqual(['task_overdue:t1:2026-12-14', 'task_due:t2:2026-12-16']);
    expect(items[0]).toMatchObject({ severity: 'danger', title: 'Overdue: Old', body: 'Was due 2026-12-14 · Site', href: '/tasks?task=t1', at: '2026-12-15T00:00:00.000Z' });
  });

  it('splits follow-ups into overdue and later today, ignoring tomorrow', () => {
    const items = buildNotifications(
      base({
        followUps: [
          { id: 'f1', title: 'Chase', dueAt: '2026-12-16T09:00:00.000Z', prospectId: 'p1', prospectName: 'Jane' },
          { id: 'f2', title: 'Call', dueAt: '2026-12-16T15:00:00.000Z', prospectId: 'p1', prospectName: 'Jane' },
          { id: 'f3', title: 'Next', dueAt: '2026-12-17T09:00:00.000Z', prospectId: 'p1', prospectName: 'Jane' },
        ],
      }),
    );
    expect(items.map((i) => i.kind)).toEqual(['follow_up_overdue', 'follow_up_due']);
    expect(items[1].severity).toBe('info');
  });

  it('covers overdue invoices, long timers and near project deadlines, most severe first', () => {
    const items = buildNotifications(
      base({
        invoices: [
          { id: 'i1', number: 'INV-2026-0004', dueDate: '2026-12-01', clientName: 'Acme', amountDue: 4200, daysOverdue: 15 },
          { id: 'i2', number: 'INV-2026-0005', dueDate: '2026-12-20', clientName: 'Acme', amountDue: 100, daysOverdue: 0 },
        ],
        runningTimer: { id: 'e1', label: 'Design', startedAt: '2026-12-16T06:00:00.000Z', minutes: 360 },
        projects: [
          { id: 'p1', name: 'Portal', dueDate: '2026-12-18' },
          { id: 'p2', name: 'Far', dueDate: '2027-01-30' },
          { id: 'p3', name: 'Today', dueDate: '2026-12-16' },
        ],
      }),
    );
    expect(items.map((i) => i.kind)).toEqual(['invoice_overdue', 'timer_running', 'project_due', 'project_due']);
    expect(items[0].body).toBe('$4,200 from Acme, 15 days late');
    expect(items[1].title).toBe('Timer running for 6h');
    expect(items.find((i) => i.entity.id === 'p1')?.title).toBe('Portal is due on 2026-12-18');
    expect(items.find((i) => i.entity.id === 'p3')).toMatchObject({ severity: 'warning', title: 'Today is due today' });
    expect(buildNotifications(base({ runningTimer: { id: 'e', label: 'x', startedAt: '2026-12-16T11:00:00.000Z', minutes: 60 } }))).toEqual([]);
  });
});

describe('saved view filters', () => {
  it('keeps known keys, stringifies scalars and drops empties', () => {
    expect(cleanFilters('tasks', { priority: 'urgent', recurring: true, q: '  ', projectId: null })).toEqual({ priority: 'urgent', recurring: 'true' });
  });
  it('rejects unknown keys and non-scalar values', () => {
    expect(() => cleanFilters('prospects', { priority: 'high' })).toThrow('Unknown filter');
    expect(() => cleanFilters('tasks', { q: ['a'] })).toThrow('must be a string');
  });
});

describe('notification amounts', () => {
  it('keeps the cents of a small overdue amount and uses the invoice\'s currency (round 8)', () => {
    const items = buildNotifications(
      base({
        currency: 'EUR',
        invoices: [{ id: 'i1', number: 'INV-1', dueDate: '2026-12-10', clientName: 'Acme', amountDue: 0.4, daysOverdue: 6, currency: 'USD' }],
      }),
    );
    expect(items[0].body).toBe('$0.40 from Acme, 6 days late');
    const whole = buildNotifications(base({ invoices: [{ id: 'i2', number: 'INV-2', dueDate: '2026-12-10', clientName: 'Acme', amountDue: 2400, daysOverdue: 6 }] }));
    expect(whole[0].body).toBe('$2,400 from Acme, 6 days late');
  });
});
