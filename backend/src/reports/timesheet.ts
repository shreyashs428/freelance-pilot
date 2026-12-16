import { round2 } from '../common/utils/text';
import { addDays, localDate } from '../common/utils/time';
import type { CsvCell } from '../common/utils/csv';

/** One finished time entry with everything a timesheet line needs (names and rate resolved). */
export interface TimesheetEntryInput {
  id: string;
  startedAt: string;
  endedAt: string;
  minutes: number;
  description: string | null;
  billable: boolean;
  taskId: string | null;
  taskTitle: string | null;
  projectId: string | null;
  projectName: string | null;
  projectColor: string | null;
  clientName: string | null;
  rate: number;
  invoiceNumber: string | null;
}

export interface TimesheetLine {
  id: string;
  date: string;
  startedAt: string;
  endedAt: string;
  minutes: number;
  description: string | null;
  taskId: string | null;
  taskTitle: string | null;
  projectId: string | null;
  projectName: string | null;
  clientName: string | null;
  billable: boolean;
  rate: number;
  /** Billable entries only: minutes × rate. */
  amount: number;
  invoiceNumber: string | null;
}

export interface TimesheetProjectTotal {
  projectId: string | null;
  projectName: string | null;
  color: string | null;
  clientName: string | null;
  minutes: number;
  billableMinutes: number;
  amount: number;
  entries: number;
}

export interface TimesheetTaskTotal {
  taskId: string | null;
  taskTitle: string | null;
  projectName: string | null;
  minutes: number;
}

export interface TimesheetTotals {
  minutes: number;
  billableMinutes: number;
  nonBillableMinutes: number;
  amount: number;
  entries: number;
  days: number;
  /** Days in the range with any time. */
  activeDays: number;
}

export interface Timesheet {
  from: string;
  to: string;
  timezone: string;
  totals: TimesheetTotals;
  byProject: TimesheetProjectTotal[];
  byTask: TimesheetTaskTotal[];
  byDay: { date: string; minutes: number; billableMinutes: number }[];
  entries: TimesheetLine[];
}

export const MAX_TIMESHEET_DAYS = 366;

export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length <= MAX_TIMESHEET_DAYS; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Groups finished entries into a timesheet; dates are the local day the entry started. */
export function buildTimesheet(entries: TimesheetEntryInput[], from: string, to: string, tz: string): Timesheet {
  const days = daysBetween(from, to);
  const byDay = new Map(days.map((d) => [d, { date: d, minutes: 0, billableMinutes: 0 }]));
  const projects = new Map<string, TimesheetProjectTotal>();
  const tasks = new Map<string, TimesheetTaskTotal>();
  const lines: TimesheetLine[] = [];
  let minutes = 0;
  let billableMinutes = 0;
  let amount = 0;

  const sorted = [...entries].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  for (const e of sorted) {
    const date = localDate(e.startedAt, tz);
    const m = Math.max(0, Number(e.minutes) || 0);
    const lineAmount = e.billable ? round2((m / 60) * e.rate) : 0;
    lines.push({
      id: e.id,
      date,
      startedAt: e.startedAt,
      endedAt: e.endedAt,
      minutes: m,
      description: e.description,
      taskId: e.taskId,
      taskTitle: e.taskTitle,
      projectId: e.projectId,
      projectName: e.projectName,
      clientName: e.clientName,
      billable: e.billable,
      rate: e.rate,
      amount: lineAmount,
      invoiceNumber: e.invoiceNumber,
    });
    minutes += m;
    amount += lineAmount;
    if (e.billable) billableMinutes += m;
    const day = byDay.get(date);
    if (day) {
      day.minutes += m;
      if (e.billable) day.billableMinutes += m;
    }
    const pKey = e.projectId ?? '-';
    let p = projects.get(pKey);
    if (!p) {
      p = { projectId: e.projectId, projectName: e.projectName, color: e.projectColor, clientName: e.clientName, minutes: 0, billableMinutes: 0, amount: 0, entries: 0 };
      projects.set(pKey, p);
    }
    p.minutes += m;
    p.entries += 1;
    p.amount += lineAmount;
    if (e.billable) p.billableMinutes += m;
    const tKey = e.taskId ?? `-:${pKey}`;
    let t = tasks.get(tKey);
    if (!t) {
      t = { taskId: e.taskId, taskTitle: e.taskTitle, projectName: e.projectName, minutes: 0 };
      tasks.set(tKey, t);
    }
    t.minutes += m;
  }

  const dayRows = [...byDay.values()];
  return {
    from,
    to,
    timezone: tz,
    totals: {
      minutes,
      billableMinutes,
      nonBillableMinutes: minutes - billableMinutes,
      amount: round2(amount),
      entries: lines.length,
      days: days.length,
      activeDays: dayRows.filter((d) => d.minutes > 0).length,
    },
    byProject: [...projects.values()].map((p) => ({ ...p, amount: round2(p.amount) })).sort((a, b) => b.minutes - a.minutes),
    byTask: [...tasks.values()].sort((a, b) => b.minutes - a.minutes).slice(0, 25),
    byDay: dayRows,
    entries: lines,
  };
}

const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;

/** Rows for the CSV download (header first); hours as decimals, money without a currency sign. */
export function timesheetCsvRows(sheet: Timesheet, currency: string): CsvCell[][] {
  const rows: CsvCell[][] = [['Date', 'Project', 'Client', 'Task', 'Description', 'Hours', 'Billable', `Rate (${currency})`, `Amount (${currency})`, 'Invoice']];
  for (const l of sheet.entries) {
    rows.push([l.date, l.projectName, l.clientName, l.taskTitle, l.description, hours(l.minutes), l.billable ? 'yes' : 'no', l.billable ? l.rate : null, l.billable ? l.amount : null, l.invoiceNumber]);
  }
  rows.push(['Total', null, null, null, null, hours(sheet.totals.minutes), null, null, sheet.totals.amount, null]);
  return rows;
}
