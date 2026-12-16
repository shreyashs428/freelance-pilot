import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Between, In, Not } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { findOwned } from '../common/database/owned';
import type { TaskPriority } from '../common/enums';
import { idsOf } from '../common/utils/sql';
import { addDays, localClock, localDate, localMinutesOfDay, startOfLocalDay, zonedTimeToUtc } from '../common/utils/time';
import { FollowUp } from '../follow-ups/follow-up.entity';
import { FollowUpsService } from '../follow-ups/follow-ups.service';
import { Invoice } from '../invoices/invoice.entity';
import { daysBetween } from '../invoices/invoice-math';
import { InvoicesService } from '../invoices/invoices.service';
import { Project } from '../projects/project.entity';
import { ProjectsService } from '../projects/projects.service';
import { Prospect } from '../prospects/prospect.entity';
import { describeRecurrence } from '../tasks/recurrence';
import { Task } from '../tasks/task.entity';
import { TasksService } from '../tasks/tasks.service';
import type { User } from '../users/user.entity';
import { CALENDAR_ITEM_TYPES, type CalendarItemType, CalendarQueryDto, MAX_CALENDAR_DAYS, RescheduleDto } from './calendar.dto';

export interface CalendarItem {
  /** `${type}:${entityId}` */
  id: string;
  type: CalendarItemType;
  entityId: string;
  title: string;
  /** Local calendar date the item falls on. */
  date: string;
  /** Local `HH:mm` for timed items (follow-ups), else null. */
  time: string | null;
  done: boolean;
  overdue: boolean;
  /** Project / client / prospect name. */
  subtitle: string | null;
  priority: TaskPriority | null;
  /** Hex colour of the linked project, when there is one. */
  color: string | null;
  /** Invoices: amount due (total, 0 once paid). */
  amount: number | null;
  /** Tasks: the repeat rule, described ("Weekly on Mon"). */
  recurrence: string | null;
  /** Whether it can be dragged to another day (paid invoices can't). */
  movable: boolean;
  /** App route that opens the record. */
  href: string;
}

export interface CalendarView {
  from: string;
  to: string;
  today: string;
  items: CalendarItem[];
}

const TYPE_ORDER: Record<CalendarItemType, number> = { follow_up: 0, task: 1, invoice: 2, project: 3 };
const pad = (n: number) => String(n).padStart(2, '0');

/** Everything with a date on it — tasks, follow-ups, invoice due dates and project deadlines — in one place. */
@Injectable()
export class CalendarService {
  constructor(
    private readonly db: DbService,
    private readonly tasks: TasksService,
    private readonly followUps: FollowUpsService,
    private readonly invoices: InvoicesService,
    private readonly projects: ProjectsService,
  ) {}

  async range(user: User, q: CalendarQueryDto): Promise<CalendarView> {
    if (q.to < q.from) throw new BadRequestException('to must be on or after from');
    if (daysBetween(q.from, q.to) + 1 > MAX_CALENDAR_DAYS) throw new BadRequestException(`A calendar range can cover at most ${MAX_CALENDAR_DAYS} days`);
    const types = new Set<CalendarItemType>(q.types?.length ? q.types : CALENDAR_ITEM_TYPES);
    const clock = localClock(user.timezone);
    const tz = clock.tz;
    const userId = user.id;
    const m = this.db.manager;
    const start = startOfLocalDay(q.from, tz).toISOString();
    const end = startOfLocalDay(addDays(q.to, 1), tz).toISOString();

    const [tasks, followUps, invoices, projects] = await Promise.all([
      types.has('task') ? m.find(Task, { where: { userId, dueDate: Between(q.from, q.to) } }) : [],
      types.has('follow_up')
        ? m
            .createQueryBuilder(FollowUp, 'f')
            .where('f.userId = :userId AND f.dueAt >= :start AND f.dueAt < :end', { userId, start, end })
            .getMany()
        : [],
      types.has('invoice') ? m.find(Invoice, { where: { userId, dueDate: Between(q.from, q.to) } }) : [],
      types.has('project') ? m.find(Project, { where: { userId, dueDate: Between(q.from, q.to), status: Not('cancelled') } }) : [],
    ]);

    const projectIds = idsOf<{ projectId: string | null }>([...tasks], (t) => t.projectId);
    const prospectIds = idsOf<{ prospectId: string | null }>([...tasks, ...followUps], (t) => t.prospectId);
    const [linkedProjects, prospects] = await Promise.all([
      projectIds.length ? m.find(Project, { select: { id: true, name: true, color: true }, where: { userId, id: In(projectIds) } }) : [],
      prospectIds.length ? m.find(Prospect, { select: { id: true, name: true, company: true }, where: { userId, id: In(prospectIds) } }) : [],
    ]);
    const projectById = new Map(linkedProjects.map((p) => [p.id, p]));
    const prospectById = new Map(prospects.map((p) => [p.id, p]));

    const items: CalendarItem[] = [];
    for (const t of tasks) {
      const project = t.projectId ? projectById.get(t.projectId) : undefined;
      const prospect = t.prospectId ? prospectById.get(t.prospectId) : undefined;
      const done = t.status === 'done';
      items.push({
        id: `task:${t.id}`,
        type: 'task',
        entityId: t.id,
        title: t.title,
        date: t.dueDate!,
        time: null,
        done,
        overdue: !done && t.dueDate! < clock.today,
        subtitle: project?.name ?? prospect?.name ?? null,
        priority: t.priority,
        color: project?.color ?? null,
        amount: null,
        recurrence: t.recurrence ? describeRecurrence(t.recurrence) : null,
        movable: true,
        href: `/tasks?task=${t.id}`,
      });
    }
    for (const f of followUps) {
      const minutes = localMinutesOfDay(f.dueAt, tz);
      const prospect = prospectById.get(f.prospectId);
      items.push({
        id: `follow_up:${f.id}`,
        type: 'follow_up',
        entityId: f.id,
        title: f.title,
        date: localDate(f.dueAt, tz),
        time: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`,
        done: !!f.done,
        overdue: !f.done && f.dueAt < clock.nowIso,
        subtitle: prospect ? prospect.company || prospect.name : null,
        priority: null,
        color: null,
        amount: null,
        recurrence: null,
        movable: true,
        href: `/prospects/${f.prospectId}`,
      });
    }
    for (const inv of invoices) {
      const paid = inv.status === 'paid';
      items.push({
        id: `invoice:${inv.id}`,
        type: 'invoice',
        entityId: inv.id,
        title: `${inv.number} due`,
        date: inv.dueDate,
        time: null,
        done: paid,
        overdue: inv.status === 'sent' && inv.dueDate < clock.today,
        subtitle: inv.clientCompany || inv.clientName,
        priority: null,
        color: null,
        amount: paid ? 0 : Number(inv.total),
        recurrence: null,
        movable: !paid,
        href: `/invoices/${inv.id}`,
      });
    }
    for (const p of projects) {
      const done = p.status === 'completed';
      items.push({
        id: `project:${p.id}`,
        type: 'project',
        entityId: p.id,
        title: `${p.name} deadline`,
        date: p.dueDate!,
        time: null,
        done,
        overdue: !done && p.dueDate! < clock.today,
        subtitle: null,
        priority: null,
        color: p.color,
        amount: null,
        recurrence: null,
        movable: true,
        href: `/projects/${p.id}`,
      });
    }
    items.sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        Number(a.done) - Number(b.done) ||
        (a.time ?? '99').localeCompare(b.time ?? '99') ||
        TYPE_ORDER[a.type] - TYPE_ORDER[b.type] ||
        a.title.localeCompare(b.title),
    );
    return { from: q.from, to: q.to, today: clock.today, items };
  }

  /** Moves one dated item to another local day, through each record's own rules. Returns the moved item. */
  async reschedule(user: User, dto: RescheduleDto): Promise<CalendarItem> {
    const tz = localClock(user.timezone).tz;
    const m = this.db.manager;
    switch (dto.type) {
      case 'task':
        await this.tasks.update(user, dto.id, { dueDate: dto.date });
        break;
      case 'follow_up': {
        const f = await findOwned(m, FollowUp, user.id, dto.id, 'Follow-up');
        const dueAt = zonedTimeToUtc(dto.date, localMinutesOfDay(f.dueAt, tz), tz).toISOString();
        await this.followUps.update(user, f.id, { dueAt });
        break;
      }
      case 'invoice': {
        const inv = await findOwned(m, Invoice, user.id, dto.id, 'Invoice');
        if (inv.status === 'paid') throw new ConflictException('A paid invoice cannot be rescheduled');
        await this.invoices.update(user, inv.id, { dueDate: dto.date });
        break;
      }
      case 'project':
        await this.projects.update(user, dto.id, { dueDate: dto.date });
        break;
    }
    const view = await this.range(user, { from: dto.date, to: dto.date, types: [dto.type] });
    const item = view.items.find((i) => i.entityId === dto.id);
    if (!item) throw new BadRequestException('The item could not be moved to that date');
    return item;
  }
}
