import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { assertAllOwned, findOwned } from '../common/database/owned';
import type { InvoiceStatus, InvoiceViewStatus } from '../common/enums';
import type { OkResponse } from '../common/types';
import { idsOf, whereContains } from '../common/utils/sql';
import { cleanText, round2 } from '../common/utils/text';
import { addDays, lastNMonths, localClock, localDate, parseUserTimestamp, startOfLocalDay, type LocalClock } from '../common/utils/time';
import { Project } from '../projects/project.entity';
import { Prospect } from '../prospects/prospect.entity';
import { Task } from '../tasks/task.entity';
import { TimeEntriesService, type TimeEntryView } from '../time-entries/time-entries.service';
import { TimeEntry } from '../time-entries/time-entry.entity';
import type { User } from '../users/user.entity';
import { Invoice, InvoiceItem, type InvoiceItemSource } from './invoice.entity';
import { computeTotals, daysBetween, groupTimeIntoLines, lineAmount, nextInvoiceNumber, viewStatus, type BillableEntry } from './invoice-math';
import { CreateInvoiceDto, InvoiceItemDto, InvoiceQueryDto, UnbilledQueryDto, UpdateInvoiceDto } from './invoices.dto';

export interface InvoiceItemView {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  source: InvoiceItemSource;
  minutes: number | null;
}

export interface InvoiceView {
  id: string;
  number: string;
  status: InvoiceViewStatus;
  prospectId: string | null;
  projectId: string | null;
  projectName: string | null;
  clientName: string;
  clientCompany: string | null;
  clientEmail: string | null;
  clientAddress: string | null;
  issueDate: string;
  dueDate: string;
  currency: string;
  taxRate: number;
  discount: number;
  subtotal: number;
  taxAmount: number;
  total: number;
  /** What is still owed: the total unless paid (0 when paid; drafts count as not yet owed). */
  amountDue: number;
  daysOverdue: number;
  notes: string | null;
  sentAt: string | null;
  paidAt: string | null;
  itemCount: number;
  billedMinutes: number;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceSender {
  name: string;
  email: string;
  businessName: string | null;
  businessAddress: string | null;
  taxId: string | null;
  paymentInstructions: string | null;
}

export interface InvoiceDetailView extends InvoiceView {
  items: InvoiceItemView[];
  from: InvoiceSender;
  timeEntries: TimeEntryView[];
}

export interface UnbilledGroup {
  projectId: string | null;
  projectName: string | null;
  prospectId: string | null;
  prospectName: string | null;
  minutes: number;
  amount: number;
  entryCount: number;
  rate: number;
  oldestStartedAt: string;
}

export interface UnbilledView {
  minutes: number;
  amount: number;
  entryCount: number;
  groups: UnbilledGroup[];
  entries?: (TimeEntryView & { rate: number; amount: number })[];
}

export interface ClientBalance {
  key: string;
  clientName: string;
  clientCompany: string | null;
  prospectId: string | null;
  outstanding: number;
  overdue: number;
  invoiceCount: number;
  oldestDueDate: string;
  maxDaysOverdue: number;
}

export interface InvoiceSummaryView {
  currency: string;
  outstanding: number;
  outstandingCount: number;
  overdue: number;
  overdueCount: number;
  draftTotal: number;
  draftCount: number;
  paidThisMonth: number;
  paidByMonth: { month: string; value: number }[];
  unbilled: { minutes: number; amount: number; entryCount: number };
  byClient: ClientBalance[];
  /**
   * Sent and paid invoices issued in another currency (before a currency change). They are left out
   * of every figure above, which are all in `currency`, instead of being added up as if they were.
   */
  otherCurrencies: { currency: string; outstanding: number; overdue: number; paidThisMonth: number; invoiceCount: number }[];
}

type UnbilledRow = BillableEntry & { prospectId: string | null; prospectName: string | null; entry: TimeEntry };

/** Content (as opposed to status) fields: only editable while the invoice is a draft. */
const DRAFT_ONLY: (keyof UpdateInvoiceDto)[] = ['clientName', 'clientCompany', 'clientEmail', 'clientAddress', 'issueDate', 'taxRate', 'discount', 'items'];

const TRANSITIONS: Record<InvoiceStatus, InvoiceStatus[]> = {
  draft: ['sent', 'paid'],
  sent: ['paid', 'draft'],
  paid: ['sent'],
};

function totalsOrThrow(lines: { amount: number }[], taxRate: number, discount: number) {
  try {
    return computeTotals(lines, taxRate, discount);
  } catch (e) {
    if (e instanceof RangeError) throw new BadRequestException(e.message);
    throw e;
  }
}

@Injectable()
export class InvoicesService {
  constructor(
    private readonly db: DbService,
    private readonly timeEntries: TimeEntriesService,
    @InjectRepository(Invoice) private readonly invoices: Repository<Invoice>,
  ) {}

  // ------------------------------------------------------------------ views

  async present(userId: string, rows: Invoice[], clock: LocalClock, m: EntityManager = this.db.manager): Promise<InvoiceView[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const projectIds = idsOf(rows, (r) => r.projectId);
    const [projects, stats] = await Promise.all([
      projectIds.length ? m.find(Project, { select: { id: true, name: true }, where: { userId, id: In(projectIds) } }) : [],
      m
        .createQueryBuilder(InvoiceItem, 'i')
        .select('i.invoiceId', 'invoiceId')
        .addSelect('COUNT(*)', 'count')
        .addSelect('COALESCE(SUM(i.minutes), 0)', 'minutes')
        .where('i.userId = :userId AND i.invoiceId IN (:...ids)', { userId, ids })
        .groupBy('i.invoiceId')
        .getRawMany<{ invoiceId: string; count: number; minutes: number }>(),
    ]);
    const names = new Map(projects.map((p) => [p.id, p.name]));
    const stat = new Map(stats.map((s) => [s.invoiceId, s]));
    return rows.map((r) => {
      const status = viewStatus(r.status, r.dueDate, clock.today);
      return {
        id: r.id,
        number: r.number,
        status,
        prospectId: r.prospectId,
        projectId: r.projectId,
        projectName: r.projectId ? (names.get(r.projectId) ?? null) : null,
        clientName: r.clientName,
        clientCompany: r.clientCompany,
        clientEmail: r.clientEmail,
        clientAddress: r.clientAddress,
        issueDate: r.issueDate,
        dueDate: r.dueDate,
        currency: r.currency,
        taxRate: Number(r.taxRate),
        discount: Number(r.discount),
        subtotal: Number(r.subtotal),
        taxAmount: Number(r.taxAmount),
        total: Number(r.total),
        amountDue: r.status === 'paid' ? 0 : Number(r.total),
        daysOverdue: status === 'overdue' ? daysBetween(r.dueDate, clock.today) : 0,
        notes: r.notes,
        sentAt: r.sentAt,
        paidAt: r.paidAt,
        itemCount: Number(stat.get(r.id)?.count ?? 0),
        billedMinutes: Number(stat.get(r.id)?.minutes ?? 0),
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      };
    });
  }

  private static itemView(i: InvoiceItem): InvoiceItemView {
    return {
      id: i.id,
      description: i.description,
      quantity: Number(i.quantity),
      unitPrice: Number(i.unitPrice),
      amount: Number(i.amount),
      source: i.source,
      minutes: i.minutes === null || i.minutes === undefined ? null : Number(i.minutes),
    };
  }

  private async detail(user: User, inv: Invoice, m: EntityManager = this.db.manager): Promise<InvoiceDetailView> {
    const clock = localClock(user.timezone);
    const [[view], items, entries] = await Promise.all([
      this.present(user.id, [inv], clock, m),
      m.find(InvoiceItem, { where: { userId: user.id, invoiceId: inv.id }, order: { position: 'ASC', createdAt: 'ASC' } }),
      m.find(TimeEntry, { where: { userId: user.id, invoiceId: inv.id }, order: { startedAt: 'ASC' } }),
    ]);
    return {
      ...view,
      items: items.map(InvoicesService.itemView),
      from: {
        name: user.name,
        email: user.email,
        businessName: user.businessName ?? null,
        businessAddress: user.businessAddress ?? null,
        taxId: user.taxId ?? null,
        paymentInstructions: user.paymentInstructions ?? null,
      },
      timeEntries: await this.timeEntries.present(user.id, entries, m),
    };
  }

  async list(user: User, q: InvoiceQueryDto): Promise<InvoiceView[]> {
    const clock = localClock(user.timezone);
    const qb = this.invoices.createQueryBuilder('v').where('v.userId = :userId', { userId: user.id });
    switch (q.status) {
      case 'draft':
      case 'paid':
        qb.andWhere('v.status = :status', { status: q.status });
        break;
      case 'outstanding':
        qb.andWhere(`v.status = 'sent'`);
        break;
      case 'sent':
        qb.andWhere(`v.status = 'sent' AND v.dueDate >= :today`, { today: clock.today });
        break;
      case 'overdue':
        qb.andWhere(`v.status = 'sent' AND v.dueDate < :today`, { today: clock.today });
        break;
    }
    if (q.prospectId) qb.andWhere('v.prospectId = :prospectId', { prospectId: q.prospectId });
    if (q.projectId) qb.andWhere('v.projectId = :projectId', { projectId: q.projectId });
    whereContains(qb, ['v.number', 'v.clientName', 'v.clientCompany'], q.q);
    qb.orderBy('v.issueDate', 'DESC').addOrderBy('v.number', 'DESC');
    return this.present(user.id, await qb.getMany(), clock);
  }

  async get(user: User, id: string): Promise<InvoiceDetailView> {
    return this.detail(user, await findOwned(this.db.manager, Invoice, user.id, id, 'Invoice'));
  }

  // ------------------------------------------------------------------ unbilled time

  private static rateOf(user: User, project: Pick<Project, 'hourlyRate'> | undefined): number {
    const r = project?.hourlyRate;
    return r !== null && r !== undefined ? Number(r) : Number(user.hourlyRate) || 0;
  }

  /** Billable, finished, not yet invoiced entries in scope, with their rate and labels. */
  private async unbilledRows(
    m: EntityManager,
    user: User,
    scope: { projectId?: string | null; prospectId?: string | null; from?: string; to?: string },
  ): Promise<UnbilledRow[]> {
    const tz = localClock(user.timezone).tz;
    const qb = m
      .createQueryBuilder(TimeEntry, 'e')
      .where('e.userId = :userId AND e.billable = 1 AND e.endedAt IS NOT NULL AND e.invoiceId IS NULL AND e.minutes > 0', { userId: user.id });
    if (scope.projectId) qb.andWhere('e.projectId = :projectId', { projectId: scope.projectId });
    else if (scope.prospectId)
      qb.andWhere(
        `(e.projectId IN (SELECT p.id FROM projects p WHERE p.userId = :userId AND p.prospectId = :prospectId)
          OR e.taskId IN (SELECT t.id FROM tasks t WHERE t.userId = :userId AND t.prospectId = :prospectId))`,
        { prospectId: scope.prospectId },
      );
    if (scope.from) qb.andWhere('e.startedAt >= :from', { from: startOfLocalDay(scope.from, tz).toISOString() });
    if (scope.to) qb.andWhere('e.startedAt < :to', { to: startOfLocalDay(addDays(scope.to, 1), tz).toISOString() });
    return this.describe(m, user, await qb.orderBy('e.startedAt', 'ASC').getMany());
  }

  private async describe(m: EntityManager, user: User, rows: TimeEntry[]): Promise<UnbilledRow[]> {
    if (!rows.length) return [];
    const taskIds = idsOf(rows, (e) => e.taskId);
    const tasks = taskIds.length
      ? await m.find(Task, { select: { id: true, title: true, projectId: true, prospectId: true }, where: { userId: user.id, id: In(taskIds) } })
      : [];
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    // An entry without a project takes its task's project (and rate), like the timesheet does.
    const projectIds = [...new Set([...idsOf(rows, (e) => e.projectId), ...idsOf(tasks, (t) => t.projectId)])];
    const projects = projectIds.length ? await m.find(Project, { where: { userId: user.id, id: In(projectIds) } }) : [];
    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const prospectIds = [...new Set([...idsOf(projects, (p) => p.prospectId), ...idsOf(tasks, (t) => t.prospectId)])];
    const prospects = prospectIds.length
      ? await m.find(Prospect, { select: { id: true, name: true, company: true }, where: { userId: user.id, id: In(prospectIds) } })
      : [];
    const prospectMap = new Map(prospects.map((p) => [p.id, p]));
    return rows.map((e) => {
      const task = e.taskId ? taskMap.get(e.taskId) : undefined;
      const projectId = e.projectId ?? task?.projectId ?? null;
      const project = projectId ? projectMap.get(projectId) : undefined;
      const prospectId = project?.prospectId ?? task?.prospectId ?? null;
      const prospect = prospectId ? prospectMap.get(prospectId) : undefined;
      return {
        id: e.id,
        taskId: e.taskId,
        taskTitle: task?.title ?? null,
        projectId: project?.id ?? null,
        projectName: project?.name ?? null,
        description: e.description,
        minutes: Number(e.minutes) || 0,
        rate: InvoicesService.rateOf(user, project),
        startedAt: e.startedAt,
        prospectId,
        prospectName: prospect ? prospect.company || prospect.name : null,
        entry: e,
      };
    });
  }

  private static aggregate(rows: UnbilledRow[]): Pick<UnbilledView, 'minutes' | 'amount' | 'entryCount' | 'groups'> {
    const groups = new Map<string, UnbilledGroup>();
    for (const r of rows) {
      const key = r.projectId ?? `prospect:${r.prospectId ?? '-'}`;
      let g = groups.get(key);
      if (!g) {
        g = { projectId: r.projectId, projectName: r.projectName, prospectId: r.prospectId, prospectName: r.prospectName, minutes: 0, amount: 0, entryCount: 0, rate: r.rate, oldestStartedAt: r.startedAt };
        groups.set(key, g);
      }
      g.minutes += r.minutes;
      g.amount = round2(g.amount + (r.minutes / 60) * r.rate);
      g.entryCount += 1;
      if (r.startedAt < g.oldestStartedAt) g.oldestStartedAt = r.startedAt;
    }
    const list = [...groups.values()].sort((a, b) => b.amount - a.amount || a.oldestStartedAt.localeCompare(b.oldestStartedAt));
    return {
      minutes: rows.reduce((n, r) => n + r.minutes, 0),
      amount: round2(list.reduce((n, g) => n + g.amount, 0)),
      entryCount: rows.length,
      groups: list,
    };
  }

  async unbilled(user: User, q: UnbilledQueryDto): Promise<UnbilledView> {
    if (q.from && q.to && q.to < q.from) throw new BadRequestException('to must be on or after from');
    const m = this.db.manager;
    if (q.projectId) await findOwned(m, Project, user.id, q.projectId, 'Project');
    if (q.prospectId) await findOwned(m, Prospect, user.id, q.prospectId, 'Prospect');
    const rows = await this.unbilledRows(m, user, q);
    const out: UnbilledView = InvoicesService.aggregate(rows);
    if (q.entries !== false) {
      const recent = rows.slice(-500);
      const views = await this.timeEntries.present(user.id, recent.map((r) => r.entry), m);
      out.entries = views.map((v, i) => ({ ...v, rate: recent[i].rate, amount: round2((recent[i].minutes / 60) * recent[i].rate) }));
    }
    return out;
  }

  // ------------------------------------------------------------------ create

  async create(user: User, dto: CreateInvoiceDto): Promise<InvoiceDetailView> {
    const clock = localClock(user.timezone);
    return this.db.write(async (m) => {
      const project = dto.projectId ? await findOwned(m, Project, user.id, dto.projectId, 'Project') : null;
      const prospectId = dto.prospectId ?? project?.prospectId ?? null;
      const prospect = prospectId ? await findOwned(m, Prospect, user.id, prospectId, 'Prospect') : null;

      const clientName = cleanText(dto.clientName) ?? prospect?.name ?? null;
      if (!clientName) throw new BadRequestException('clientName is required when the invoice is not linked to a prospect');

      // ---- time to bill
      const picked = new Map<string, UnbilledRow>();
      if (dto.timeEntryIds?.length) {
        const rows = await assertAllOwned(m, TimeEntry, user.id, dto.timeEntryIds, 'Time entry');
        const bad = rows.filter((e) => !e.billable || !e.endedAt || e.invoiceId);
        if (bad.length) {
          const why = bad[0].invoiceId ? 'is already invoiced' : !bad[0].endedAt ? 'is still running' : 'is not billable';
          throw new ConflictException(`${bad.length === 1 ? 'A time entry' : `${bad.length} time entries`} cannot be billed: the first one ${why}`);
        }
        for (const r of await this.describe(m, user, rows)) picked.set(r.id, r);
      }
      if (dto.includeUnbilledTime) {
        if (!project && !prospect) throw new BadRequestException('Pass projectId or prospectId to include unbilled time');
        if (dto.from && dto.to && dto.to < dto.from) throw new BadRequestException('to must be on or after from');
        const rows = await this.unbilledRows(m, user, { projectId: project?.id, prospectId: project ? null : prospect?.id, from: dto.from, to: dto.to });
        for (const r of rows) picked.set(r.id, r);
      }
      const timeLines = groupTimeIntoLines([...picked.values()]);
      const manual = (dto.items ?? []).map((i) => ({ description: i.description.trim(), quantity: i.quantity, unitPrice: i.unitPrice, amount: lineAmount(i.quantity, i.unitPrice) }));
      if (!timeLines.length && !manual.length) {
        throw new BadRequestException(dto.includeUnbilledTime ? 'There is no unbilled billable time to invoice, and no line items were given' : 'Add at least one line item or some time entries');
      }

      // ---- dates & totals
      const issueDate = dto.issueDate ?? clock.today;
      const dueDate = dto.dueDate ?? addDays(issueDate, Number(user.paymentTermsDays ?? 14));
      if (dueDate < issueDate) throw new BadRequestException('dueDate must be on or after issueDate');
      const taxRate = dto.taxRate ?? Number(user.defaultTaxRate ?? 0);
      const totals = totalsOrThrow([...timeLines, ...manual], taxRate, dto.discount ?? 0);

      const year = issueDate.slice(0, 4);
      const existing = await m
        .createQueryBuilder(Invoice, 'v')
        .select('v.number', 'number')
        .where('v.userId = :userId AND v.number LIKE :prefix', { userId: user.id, prefix: `INV-${year}-%` })
        .getRawMany<{ number: string }>();

      const inv = m.create(Invoice, {
        userId: user.id,
        number: nextInvoiceNumber(existing.map((e) => e.number), year),
        status: 'draft',
        prospectId: prospect?.id ?? null,
        projectId: project?.id ?? null,
        clientName,
        clientCompany: dto.clientCompany !== undefined ? cleanText(dto.clientCompany) : (prospect?.company ?? null),
        clientEmail: dto.clientEmail !== undefined ? cleanText(dto.clientEmail) : (prospect?.email ?? null),
        clientAddress: cleanText(dto.clientAddress),
        issueDate,
        dueDate,
        currency: user.currency || 'USD',
        taxRate,
        discount: totals.discount,
        subtotal: totals.subtotal,
        taxAmount: totals.taxAmount,
        total: totals.total,
        notes: cleanText(dto.notes),
        sentAt: null,
        paidAt: null,
      });
      await m.save(inv);

      let position = 0;
      for (const line of timeLines) {
        const item = await m.save(
          m.create(InvoiceItem, { userId: user.id, invoiceId: inv.id, position: position++, description: line.description, quantity: line.quantity, unitPrice: line.unitPrice, amount: line.amount, source: 'time', minutes: line.minutes }),
        );
        await m.update(TimeEntry, { userId: user.id, id: In(line.entryIds) }, { invoiceId: inv.id, invoiceItemId: item.id });
      }
      for (const line of manual) {
        await m.save(m.create(InvoiceItem, { userId: user.id, invoiceId: inv.id, position: position++, ...line, source: 'manual', minutes: null }));
      }
      return this.detail(user, inv, m);
    });
  }

  // ------------------------------------------------------------------ update

  private async replaceItems(m: EntityManager, userId: string, inv: Invoice, items: InvoiceItemDto[]): Promise<void> {
    const current = await m.find(InvoiceItem, { where: { userId, invoiceId: inv.id } });
    const byId = new Map(current.map((i) => [i.id, i]));
    const kept = new Set<string>();
    for (const [position, dto] of items.entries()) {
      const existing = dto.id ? byId.get(dto.id) : undefined;
      if (dto.id && !existing) throw new BadRequestException(`Line item ${dto.id} is not on this invoice`);
      if (existing) {
        if (kept.has(existing.id)) throw new BadRequestException(`Line item ${existing.id} is listed twice`);
        kept.add(existing.id);
        Object.assign(existing, { position, description: dto.description.trim(), quantity: dto.quantity, unitPrice: dto.unitPrice, amount: lineAmount(dto.quantity, dto.unitPrice) });
        await m.save(existing);
      } else {
        await m.save(
          m.create(InvoiceItem, { userId, invoiceId: inv.id, position, description: dto.description.trim(), quantity: dto.quantity, unitPrice: dto.unitPrice, amount: lineAmount(dto.quantity, dto.unitPrice), source: 'manual', minutes: null }),
        );
      }
    }
    const dropped = current.filter((i) => !kept.has(i.id));
    if (dropped.length) {
      const ids = dropped.map((i) => i.id);
      await m.update(TimeEntry, { userId, invoiceItemId: In(ids) }, { invoiceId: null, invoiceItemId: null });
      await m.delete(InvoiceItem, { userId, id: In(ids) });
    }
  }

  private async recompute(m: EntityManager, userId: string, inv: Invoice): Promise<void> {
    const items = await m.find(InvoiceItem, { select: { id: true, amount: true }, where: { userId, invoiceId: inv.id } });
    const totals = totalsOrThrow(items, Number(inv.taxRate), Number(inv.discount));
    inv.subtotal = totals.subtotal;
    inv.taxAmount = totals.taxAmount;
    inv.total = totals.total;
    inv.discount = totals.discount;
  }

  async update(user: User, id: string, dto: UpdateInvoiceDto): Promise<InvoiceDetailView> {
    return this.db.write(async (m) => {
      const inv = await findOwned(m, Invoice, user.id, id, 'Invoice');
      const target = dto.status ?? inv.status;
      const contentEdit = DRAFT_ONLY.filter((k) => dto[k] !== undefined);
      if (contentEdit.length && inv.status !== 'draft' && target !== 'draft') {
        throw new ConflictException(`Only draft invoices can be edited (${contentEdit.join(', ')}). Revert it to draft first.`);
      }
      if (dto.dueDate !== undefined && inv.status === 'paid' && target === 'paid') throw new ConflictException('A paid invoice cannot be edited');

      if (dto.clientName !== undefined) {
        const name = cleanText(dto.clientName);
        if (!name) throw new BadRequestException('clientName cannot be empty');
        inv.clientName = name;
      }
      if (dto.clientCompany !== undefined) inv.clientCompany = cleanText(dto.clientCompany);
      if (dto.clientEmail !== undefined) inv.clientEmail = cleanText(dto.clientEmail);
      if (dto.clientAddress !== undefined) inv.clientAddress = cleanText(dto.clientAddress);
      if (dto.notes !== undefined) inv.notes = cleanText(dto.notes);
      if (dto.issueDate !== undefined) inv.issueDate = dto.issueDate;
      if (dto.dueDate !== undefined) inv.dueDate = dto.dueDate;
      if (inv.dueDate < inv.issueDate) throw new BadRequestException('dueDate must be on or after issueDate');
      if (dto.taxRate !== undefined) inv.taxRate = dto.taxRate;
      if (dto.discount !== undefined) inv.discount = dto.discount;
      if (dto.items) await this.replaceItems(m, user.id, inv, dto.items);
      if (dto.items || dto.taxRate !== undefined || dto.discount !== undefined) await this.recompute(m, user.id, inv);

      if (dto.paidAt !== undefined && target !== 'paid') throw new BadRequestException('paidAt can only be set on a paid invoice');
      const now = new Date().toISOString();
      // A bare date is noon in the user's timezone (or now, for today before noon).
      const paidAt = dto.paidAt ? parseUserTimestamp(dto.paidAt, localClock(user.timezone).tz, 12 * 60, new Date(now)) : null;
      if (dto.status && dto.status !== inv.status) {
        if (!TRANSITIONS[inv.status].includes(dto.status)) {
          throw new ConflictException(`A ${inv.status} invoice cannot be marked ${dto.status}`);
        }
        if (dto.status === 'draft') {
          inv.sentAt = null;
          inv.paidAt = null;
        } else if (dto.status === 'sent') {
          inv.sentAt ??= now;
          inv.paidAt = null;
        } else {
          inv.paidAt = paidAt ?? now;
          inv.sentAt ??= inv.paidAt;
        }
        inv.status = dto.status;
      } else if (paidAt) {
        inv.paidAt = paidAt;
      }
      if (inv.paidAt && inv.paidAt > new Date(Date.now() + 60_000).toISOString()) throw new BadRequestException('paidAt cannot be in the future');
      inv.updatedAt = now;
      await m.save(inv);
      return this.detail(user, inv, m);
    });
  }

  async remove(user: User, id: string): Promise<OkResponse> {
    await this.db.write(async (m) => {
      const inv = await findOwned(m, Invoice, user.id, id, 'Invoice');
      if (inv.status !== 'draft') throw new ConflictException('Only draft invoices can be deleted. Revert it to draft first.');
      await m.update(TimeEntry, { userId: user.id, invoiceId: inv.id }, { invoiceId: null, invoiceItemId: null });
      await m.delete(InvoiceItem, { userId: user.id, invoiceId: inv.id });
      await m.delete(Invoice, { userId: user.id, id: inv.id });
    });
    return { ok: true };
  }

  // ------------------------------------------------------------------ receivables

  async summary(user: User, now: Date = new Date()): Promise<InvoiceSummaryView> {
    const clock = localClock(user.timezone, now);
    const m = this.db.manager;
    const [rows, unbilledRows] = await Promise.all([m.find(Invoice, { where: { userId: user.id } }), this.unbilledRows(m, user, {})]);
    const months = lastNMonths(clock.month, 6);
    const paidByMonth = new Map(months.map((mo) => [mo, 0]));
    let outstanding = 0;
    let outstandingCount = 0;
    let overdue = 0;
    let overdueCount = 0;
    let draftTotal = 0;
    let draftCount = 0;
    const clients = new Map<string, ClientBalance>();
    const currency = user.currency || 'USD';
    const others = new Map<string, InvoiceSummaryView['otherCurrencies'][number]>();
    for (const r of rows) {
      const total = Number(r.total);
      if ((r.currency || currency) !== currency && r.status !== 'draft') {
        const o = others.get(r.currency) ?? { currency: r.currency, outstanding: 0, overdue: 0, paidThisMonth: 0, invoiceCount: 0 };
        others.set(r.currency, o);
        o.invoiceCount += 1;
        if (r.status === 'paid') {
          if (r.paidAt && localDate(r.paidAt, clock.tz).slice(0, 7) === clock.month) o.paidThisMonth = round2(o.paidThisMonth + total);
        } else {
          o.outstanding = round2(o.outstanding + total);
          if (viewStatus(r.status, r.dueDate, clock.today) === 'overdue') o.overdue = round2(o.overdue + total);
        }
        continue;
      }
      if (r.status === 'draft') {
        draftTotal += total;
        draftCount += 1;
        continue;
      }
      if (r.status === 'paid') {
        if (r.paidAt) {
          const mo = localDate(r.paidAt, clock.tz).slice(0, 7);
          if (paidByMonth.has(mo)) paidByMonth.set(mo, paidByMonth.get(mo)! + total);
        }
        continue;
      }
      const late = viewStatus(r.status, r.dueDate, clock.today) === 'overdue';
      outstanding += total;
      outstandingCount += 1;
      if (late) {
        overdue += total;
        overdueCount += 1;
      }
      const key = r.prospectId ?? `name:${(r.clientCompany || r.clientName).toLowerCase()}`;
      let c = clients.get(key);
      if (!c) {
        c = { key, clientName: r.clientName, clientCompany: r.clientCompany, prospectId: r.prospectId, outstanding: 0, overdue: 0, invoiceCount: 0, oldestDueDate: r.dueDate, maxDaysOverdue: 0 };
        clients.set(key, c);
      }
      c.outstanding = round2(c.outstanding + total);
      c.invoiceCount += 1;
      if (r.dueDate < c.oldestDueDate) c.oldestDueDate = r.dueDate;
      if (late) {
        c.overdue = round2(c.overdue + total);
        c.maxDaysOverdue = Math.max(c.maxDaysOverdue, daysBetween(r.dueDate, clock.today));
      }
    }
    const unbilled = InvoicesService.aggregate(unbilledRows);
    return {
      currency,
      outstanding: round2(outstanding),
      outstandingCount,
      overdue: round2(overdue),
      overdueCount,
      draftTotal: round2(draftTotal),
      draftCount,
      paidThisMonth: round2(paidByMonth.get(clock.month) ?? 0),
      paidByMonth: months.map((month) => ({ month, value: round2(paidByMonth.get(month) ?? 0) })),
      unbilled: { minutes: unbilled.minutes, amount: unbilled.amount, entryCount: unbilled.entryCount },
      byClient: [...clients.values()].sort((a, b) => b.overdue - a.overdue || b.outstanding - a.outstanding || a.oldestDueDate.localeCompare(b.oldestDueDate)),
      otherCurrencies: [...others.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
    };
  }
}
