import { computeTotals, daysBetween, groupTimeIntoLines, lineAmount, nextInvoiceNumber, viewStatus, type BillableEntry } from './invoice-math';

describe('invoice math', () => {
  it('rounds line amounts to cents', () => {
    expect(lineAmount(1.333, 95)).toBe(126.64);
    expect(lineAmount(2, 0.1)).toBe(0.2);
  });

  it('applies the discount before tax and rounds every step', () => {
    expect(computeTotals([{ amount: 1000 }, { amount: 250.5 }], 20, 50.5)).toEqual({ subtotal: 1250.5, discount: 50.5, taxAmount: 240, total: 1440 });
    expect(computeTotals([{ amount: 99.99 }], 0, 0)).toEqual({ subtotal: 99.99, discount: 0, taxAmount: 0, total: 99.99 });
    expect(computeTotals([], 10, 0).total).toBe(0);
  });

  it('rejects a discount larger than the subtotal', () => {
    expect(() => computeTotals([{ amount: 100 }], 0, 100.01)).toThrow(RangeError);
  });

  it('numbers invoices sequentially per issue year', () => {
    expect(nextInvoiceNumber([], '2026')).toBe('INV-2026-0001');
    expect(nextInvoiceNumber(['INV-2026-0001', 'INV-2026-0009', 'INV-2025-0042', 'custom-7'], '2026')).toBe('INV-2026-0010');
    expect(nextInvoiceNumber(['INV-2026-0003'], '2027')).toBe('INV-2027-0001');
    expect(nextInvoiceNumber(['INV-2026-9999'], '2026')).toBe('INV-2026-10000');
  });

  it('derives overdue from sent + past due date', () => {
    expect(viewStatus('sent', '2026-12-15', '2026-12-16')).toBe('overdue');
    expect(viewStatus('sent', '2026-12-16', '2026-12-16')).toBe('sent');
    expect(viewStatus('paid', '2026-01-01', '2026-12-16')).toBe('paid');
    expect(viewStatus('draft', '2026-01-01', '2026-12-16')).toBe('draft');
    expect(daysBetween('2026-12-01', '2026-12-16')).toBe(15);
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
  });

  it('groups time into one line per task and one per project for loose entries', () => {
    const base = { projectId: 'p1', projectName: 'Portal', rate: 100, description: null } as const;
    const entries: BillableEntry[] = [
      { ...base, id: 'e3', taskId: null, taskTitle: null, description: 'Standup notes', minutes: 30, startedAt: '2026-12-03T09:00:00Z' },
      { ...base, id: 'e1', taskId: 't1', taskTitle: 'Map view', minutes: 90, startedAt: '2026-12-01T09:00:00Z' },
      { ...base, id: 'e2', taskId: 't1', taskTitle: 'Map view', minutes: 45, startedAt: '2026-12-02T09:00:00Z' },
      { ...base, id: 'e4', taskId: null, taskTitle: null, description: 'standup NOTES', minutes: 10, startedAt: '2026-12-04T09:00:00Z' },
      { ...base, id: 'e5', taskId: null, taskTitle: null, description: 'Client call', minutes: 20, startedAt: '2026-12-05T09:00:00Z' },
      { ...base, id: 'e0', taskId: 't2', taskTitle: 'Zero', minutes: 0, startedAt: '2026-12-01T08:00:00Z' },
    ];
    const lines = groupTimeIntoLines(entries);
    expect(lines).toEqual([
      { description: 'Map view', minutes: 135, quantity: 2.25, unitPrice: 100, amount: 225, entryIds: ['e1', 'e2'] },
      { description: 'Portal: Standup notes; Client call', minutes: 60, quantity: 1, unitPrice: 100, amount: 100, entryIds: ['e3', 'e4', 'e5'] },
    ]);
  });

  it('splits a task across rates and labels entries without project or notes', () => {
    const lines = groupTimeIntoLines([
      { id: 'a', taskId: 't', taskTitle: 'T', projectId: null, projectName: null, description: null, minutes: 60, rate: 80, startedAt: '2026-12-01T00:00:00Z' },
      { id: 'b', taskId: 't', taskTitle: 'T', projectId: null, projectName: null, description: null, minutes: 60, rate: 90, startedAt: '2026-12-02T00:00:00Z' },
      { id: 'c', taskId: null, taskTitle: null, projectId: null, projectName: null, description: null, minutes: 20, rate: 90, startedAt: '2026-12-03T00:00:00Z' },
    ]);
    expect(lines.map((l) => [l.description, l.unitPrice, l.amount])).toEqual([
      ['T', 80, 80],
      ['T', 90, 90],
      // 20 min = 0.33 h: amounts always equal quantity × rate, as printed on the invoice.
      ['Professional services', 90, 29.7],
    ]);
  });
});
