import type { InvoiceStatus, InvoiceViewStatus } from '../common/enums';
import { round2 } from '../common/utils/text';
import { isDateString } from '../common/utils/time';

/** Pure invoice arithmetic, numbering and time grouping (no I/O, unit tested). */

export interface Totals {
  subtotal: number;
  discount: number;
  taxAmount: number;
  total: number;
}

export function lineAmount(quantity: number, unitPrice: number): number {
  return round2(Number(quantity) * Number(unitPrice));
}

/**
 * subtotal = Σ line amounts; tax applies after the discount; everything rounded to cents.
 * Throws a RangeError when the discount exceeds the subtotal (the caller maps it to a 400).
 */
export function computeTotals(lines: readonly { amount: number }[], taxRate: number, discount: number): Totals {
  const subtotal = round2(lines.reduce((n, l) => n + Number(l.amount), 0));
  const disc = round2(Math.max(0, Number(discount) || 0));
  if (disc > subtotal) throw new RangeError('discount cannot exceed the subtotal');
  const rate = Math.max(0, Number(taxRate) || 0);
  const taxAmount = round2(((subtotal - disc) * rate) / 100);
  return { subtotal, discount: disc, taxAmount, total: round2(subtotal - disc + taxAmount) };
}

const NUMBER_RE = /^INV-(\d{4})-(\d+)$/;

/** Next sequential number for the issue year: `INV-2026-0001`, `INV-2026-0002`, … */
export function nextInvoiceNumber(existing: readonly string[], year: string): string {
  let max = 0;
  for (const n of existing) {
    const m = NUMBER_RE.exec(n);
    if (m && m[1] === year) max = Math.max(max, Number(m[2]));
  }
  return `INV-${year}-${String(max + 1).padStart(4, '0')}`;
}

/** What the client sees: a sent invoice past its due date (in the user's calendar) is overdue. */
export function viewStatus(status: InvoiceStatus, dueDate: string, today: string): InvoiceViewStatus {
  return status === 'sent' && dueDate < today ? 'overdue' : status;
}

/** Whole days between two calendar dates (b − a). */
export function daysBetween(a: string, b: string): number {
  if (!isDateString(a) || !isDateString(b)) return 0;
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export interface BillableEntry {
  id: string;
  taskId: string | null;
  taskTitle: string | null;
  projectId: string | null;
  projectName: string | null;
  description: string | null;
  minutes: number;
  rate: number;
  startedAt: string;
}

export interface TimeLine {
  description: string;
  minutes: number;
  quantity: number;
  unitPrice: number;
  amount: number;
  entryIds: string[];
}

/**
 * Groups billable entries into invoice lines: one line per task (at its rate), and one line per
 * project for entries without a task, described by their distinct notes. Lines keep the order in
 * which their first entry was worked. Quantity is hours with 2 decimals.
 */
export function groupTimeIntoLines(entries: readonly BillableEntry[]): TimeLine[] {
  const sorted = [...entries].filter((e) => e.minutes > 0).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const groups = new Map<string, { entries: BillableEntry[]; notes: string[] }>();
  for (const e of sorted) {
    const key = `${e.taskId ? `task:${e.taskId}` : `project:${e.projectId ?? '-'}`}@${e.rate}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { entries: [], notes: [] }));
    g.entries.push(e);
    const note = e.description?.trim();
    if (note && !g.notes.some((n) => n.toLowerCase() === note.toLowerCase())) g.notes.push(note);
  }
  return [...groups.values()].map(({ entries: rows, notes }) => {
    const first = rows[0];
    const minutes = rows.reduce((n, r) => n + r.minutes, 0);
    let description: string;
    if (first.taskTitle) description = first.taskTitle;
    else {
      const head = first.projectName ?? 'Professional services';
      const shown = notes.slice(0, 3).join('; ');
      description = shown ? `${head}: ${shown}${notes.length > 3 ? ` (+${notes.length - 3} more)` : ''}` : head;
    }
    const quantity = round2(minutes / 60);
    return {
      description: description.slice(0, 500),
      minutes,
      quantity,
      unitPrice: first.rate,
      amount: lineAmount(quantity, first.rate),
      entryIds: rows.map((r) => r.id),
    };
  });
}
