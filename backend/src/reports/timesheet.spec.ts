import { buildTimesheet, daysBetween, timesheetCsvRows, type TimesheetEntryInput } from './timesheet';

const entry = (over: Partial<TimesheetEntryInput>): TimesheetEntryInput => ({
  id: 'e',
  startedAt: '2026-12-14T09:00:00.000Z',
  endedAt: '2026-12-14T10:00:00.000Z',
  minutes: 60,
  description: null,
  billable: true,
  taskId: null,
  taskTitle: null,
  projectId: 'p1',
  projectName: 'Website',
  projectColor: '#6366f1',
  clientName: 'Acme',
  rate: 100,
  invoiceNumber: null,
  ...over,
});

describe('timesheet', () => {
  it('lists every day of the range', () => {
    expect(daysBetween('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  });

  it('totals by day, project and task, billing only billable time at its rate', () => {
    const sheet = buildTimesheet(
      [
        entry({ id: 'a', minutes: 90, taskId: 't1', taskTitle: 'Design' }),
        entry({ id: 'b', startedAt: '2026-12-15T08:00:00.000Z', minutes: 30, billable: false, taskId: 't1', taskTitle: 'Design' }),
        entry({ id: 'c', startedAt: '2026-12-15T23:30:00.000Z', minutes: 45, projectId: 'p2', projectName: 'Audit', rate: 80 }),
      ],
      '2026-12-14',
      '2026-12-20',
      'Europe/Berlin',
    );
    expect(sheet.totals).toEqual({ minutes: 165, billableMinutes: 135, nonBillableMinutes: 30, amount: 210, entries: 3, days: 7, activeDays: 3 });
    // 23:30 UTC on the 15th is the 16th in Berlin.
    expect(sheet.byDay.slice(0, 3)).toEqual([
      { date: '2026-12-14', minutes: 90, billableMinutes: 90 },
      { date: '2026-12-15', minutes: 30, billableMinutes: 0 },
      { date: '2026-12-16', minutes: 45, billableMinutes: 45 },
    ]);
    expect(sheet.byProject.map((p) => [p.projectName, p.minutes, p.amount])).toEqual([
      ['Website', 120, 150],
      ['Audit', 45, 60],
    ]);
    expect(sheet.byTask[0]).toMatchObject({ taskTitle: 'Design', minutes: 120 });
    expect(sheet.entries.map((l) => l.amount)).toEqual([150, 0, 60]);
  });

  it('exports CSV rows with decimal hours and a total line', () => {
    const sheet = buildTimesheet([entry({ minutes: 75, description: '=SUM(A1)' })], '2026-12-14', '2026-12-14', 'UTC');
    const rows = timesheetCsvRows(sheet, 'EUR');
    expect(rows[0]).toContain('Amount (EUR)');
    expect(rows[1]).toEqual(['2026-12-14', 'Website', 'Acme', null, '=SUM(A1)', 1.25, 'yes', 100, 125, null]);
    expect(rows[2]).toEqual(['Total', null, null, null, null, 1.25, null, null, 125, null]);
  });
});
