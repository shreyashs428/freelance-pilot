import { round2 } from '../common/utils/text';

export type IncomeGoalStatus = 'reached' | 'on_track' | 'behind';

export interface IncomeGoalView {
  month: string; // YYYY-MM
  target: number;
  /** Invoices paid this month (money in). */
  collected: number;
  /** Outstanding invoices due by the end of the month (incl. overdue): likely to land. */
  invoicedDue: number;
  /** Probability-weighted value of open deals expected to close this month. */
  pipelineWeighted: number;
  /** collected + invoicedDue + pipelineWeighted. */
  projected: number;
  /** collected / target, percent (may exceed 100). */
  progress: number;
  /** Where collections "should" be today on a straight line from 0 to the target, percent of the month elapsed. */
  expectedProgress: number;
  remaining: number;
  daysLeft: number;
  /** remaining spread over the days left (including today). */
  neededPerDay: number;
  status: IncomeGoalStatus;
}

export interface IncomeGoalInput {
  target: number | null | undefined;
  today: string; // YYYY-MM-DD, user's timezone
  collected: number;
  outstandingInvoices: { total: number; dueDate: string }[];
  openDeals: { value: number; probability: number; expectedCloseDate: string | null }[];
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * Monthly income goal pacing. "On track" means the money already in plus what is reasonably
 * expected this month (invoices falling due, weighted deals closing) covers the target.
 */
export function incomeGoal(input: IncomeGoalInput): IncomeGoalView | null {
  const target = Number(input.target);
  if (!Number.isFinite(target) || target <= 0) return null;
  const month = input.today.slice(0, 7);
  const monthEnd = `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
  const day = Number(input.today.slice(8, 10));
  const total = daysInMonth(month);
  const collected = round2(Math.max(0, input.collected));
  const invoicedDue = round2(input.outstandingInvoices.filter((i) => i.dueDate <= monthEnd).reduce((n, i) => n + Number(i.total), 0));
  const pipelineWeighted = round2(
    input.openDeals
      .filter((d) => d.expectedCloseDate && d.expectedCloseDate <= monthEnd)
      .reduce((n, d) => n + (Number(d.value) * Number(d.probability)) / 100, 0),
  );
  const projected = round2(collected + invoicedDue + pipelineWeighted);
  const remaining = round2(Math.max(0, target - collected));
  const daysLeft = Math.max(1, total - day + 1);
  const status: IncomeGoalStatus = collected >= target ? 'reached' : projected >= target ? 'on_track' : 'behind';
  return {
    month,
    target: round2(target),
    collected,
    invoicedDue,
    pipelineWeighted,
    projected,
    progress: Math.round((collected / target) * 1000) / 10,
    expectedProgress: Math.round((day / total) * 1000) / 10,
    remaining,
    daysLeft,
    neededPerDay: round2(remaining / daysLeft),
    status,
  };
}
