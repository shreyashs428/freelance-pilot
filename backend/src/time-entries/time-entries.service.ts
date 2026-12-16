import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, Repository } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { findOwned } from '../common/database/owned';
import type { OkResponse } from '../common/types';
import { idsOf } from '../common/utils/sql';
import { cleanText } from '../common/utils/text';
import { addDays, minutesBetween, parseUserTimestamp, safeTimezone, startOfLocalDay } from '../common/utils/time';
import { Invoice } from '../invoices/invoice.entity';
import { Project } from '../projects/project.entity';
import { Task } from '../tasks/task.entity';
import type { User } from '../users/user.entity';
import { entryMinutes } from './time-math';
import { TimeEntry } from './time-entry.entity';
import { CreateTimeEntryDto, StartTimerDto, TimeEntryQueryDto, UpdateTimeEntryDto } from './time-entries.dto';

export interface TimeEntryView {
  id: string;
  description: string | null;
  taskId: string | null;
  taskTitle: string | null;
  projectId: string | null;
  projectName: string | null;
  startedAt: string;
  endedAt: string | null;
  minutes: number;
  billable: boolean;
  /** Set when the entry has been billed; billed entries are locked. */
  invoiceId: string | null;
  invoiceNumber: string | null;
  createdAt: string;
}

const MAX_ENTRY_MS = 24 * 3_600_000;

@Injectable()
export class TimeEntriesService {
  constructor(
    private readonly db: DbService,
    @InjectRepository(TimeEntry) private readonly entries: Repository<TimeEntry>,
  ) {}

  async present(userId: string, rows: TimeEntry[], manager: EntityManager = this.db.manager): Promise<TimeEntryView[]> {
    if (!rows.length) return [];
    const taskIds = idsOf(rows, (e) => e.taskId);
    const projectIds = idsOf(rows, (e) => e.projectId);
    const invoiceIds = idsOf(rows, (e) => e.invoiceId);
    const [tasks, projects, invoices] = await Promise.all([
      taskIds.length ? manager.find(Task, { select: { id: true, title: true }, where: { userId, id: In(taskIds) } }) : [],
      projectIds.length ? manager.find(Project, { select: { id: true, name: true }, where: { userId, id: In(projectIds) } }) : [],
      invoiceIds.length ? manager.find(Invoice, { select: { id: true, number: true }, where: { userId, id: In(invoiceIds) } }) : [],
    ]);
    const titles = new Map(tasks.map((t) => [t.id, t.title]));
    const names = new Map(projects.map((p) => [p.id, p.name]));
    const numbers = new Map(invoices.map((v) => [v.id, v.number]));
    const now = new Date();
    return rows.map((e) => ({
      id: e.id,
      description: e.description,
      taskId: e.taskId,
      taskTitle: e.taskId ? (titles.get(e.taskId) ?? null) : null,
      projectId: e.projectId,
      projectName: e.projectId ? (names.get(e.projectId) ?? null) : null,
      startedAt: e.startedAt,
      endedAt: e.endedAt,
      minutes: entryMinutes(e, now),
      billable: !!e.billable,
      invoiceId: e.invoiceId ?? null,
      invoiceNumber: e.invoiceId ? (numbers.get(e.invoiceId) ?? null) : null,
      createdAt: e.createdAt,
    }));
  }

  private async one(userId: string, e: TimeEntry, m?: EntityManager): Promise<TimeEntryView> {
    return (await this.present(userId, [e], m))[0];
  }

  async list(user: User, q: TimeEntryQueryDto): Promise<TimeEntryView[]> {
    if (q.from && q.to && q.to < q.from) throw new BadRequestException('to must be on or after from');
    const tz = safeTimezone(user.timezone);
    const qb = this.entries.createQueryBuilder('e').where('e.userId = :userId', { userId: user.id });
    if (q.from) qb.andWhere('e.startedAt >= :from', { from: startOfLocalDay(q.from, tz).toISOString() });
    if (q.to) qb.andWhere('e.startedAt < :to', { to: startOfLocalDay(addDays(q.to, 1), tz).toISOString() });
    if (q.projectId) qb.andWhere('e.projectId = :projectId', { projectId: q.projectId });
    if (q.taskId) qb.andWhere('e.taskId = :taskId', { taskId: q.taskId });
    qb.orderBy('e.startedAt', 'DESC').addOrderBy('e.createdAt', 'DESC');
    return this.present(user.id, await qb.getMany());
  }

  /** Validates links; a task's project is inherited when no project is given. */
  private async resolveLinks(
    m: EntityManager,
    userId: string,
    dto: { taskId?: string | null; projectId?: string | null },
    current?: { taskId: string | null; projectId: string | null },
  ): Promise<{ taskId: string | null; projectId: string | null }> {
    const taskId = dto.taskId !== undefined ? dto.taskId : (current?.taskId ?? null);
    let projectId = dto.projectId !== undefined ? dto.projectId : (current?.projectId ?? null);
    if (dto.taskId) {
      const task = await findOwned(m, Task, userId, dto.taskId, 'Task');
      if (dto.projectId === undefined && task.projectId && (!current || !current.projectId)) projectId = task.projectId;
    }
    if (dto.projectId) await findOwned(m, Project, userId, dto.projectId, 'Project');
    return { taskId, projectId };
  }

  private static checkRange(startedAt: string, endedAt: string) {
    const ms = new Date(endedAt).getTime() - new Date(startedAt).getTime();
    if (!(ms > 0)) throw new BadRequestException('endedAt must be after startedAt');
    if (ms > MAX_ENTRY_MS) throw new BadRequestException('A time entry cannot be longer than 24 hours');
  }

  async create(user: User, dto: CreateTimeEntryDto): Promise<TimeEntryView> {
    const tz = safeTimezone(user.timezone);
    const startedAt = parseUserTimestamp(dto.startedAt, tz);
    const endedAt = parseUserTimestamp(dto.endedAt, tz);
    TimeEntriesService.checkRange(startedAt, endedAt);
    return this.db.write(async (m) => {
      const links = await this.resolveLinks(m, user.id, dto);
      const e = m.create(TimeEntry, {
        userId: user.id,
        description: cleanText(dto.description),
        ...links,
        startedAt,
        endedAt,
        minutes: minutesBetween(startedAt, endedAt),
        billable: dto.billable ?? true,
      });
      await m.save(e);
      return this.one(user.id, e, m);
    });
  }

  async update(user: User, id: string, dto: UpdateTimeEntryDto): Promise<TimeEntryView> {
    return this.db.write(async (m) => {
      const e = await findOwned(m, TimeEntry, user.id, id, 'Time entry');
      if (e.invoiceId) {
        const locked = (['startedAt', 'endedAt', 'billable', 'taskId', 'projectId'] as const).filter((k) => dto[k] !== undefined);
        if (locked.length) await this.throwBilled(m, user.id, e.invoiceId, `change its ${locked.join(', ')}`);
      }
      Object.assign(e, await this.resolveLinks(m, user.id, dto, e));
      if (dto.description !== undefined) e.description = cleanText(dto.description);
      if (dto.billable !== undefined) e.billable = dto.billable;
      if (dto.startedAt !== undefined) e.startedAt = parseUserTimestamp(dto.startedAt, safeTimezone(user.timezone));
      if (dto.endedAt !== undefined) e.endedAt = parseUserTimestamp(dto.endedAt, safeTimezone(user.timezone));
      if (e.endedAt) {
        // Only a change of times is checked: a forgotten timer stopped after more than 24 hours must
        // still be renameable or made non-billable (and its times can then be corrected).
        if (dto.startedAt !== undefined || dto.endedAt !== undefined) TimeEntriesService.checkRange(e.startedAt, e.endedAt);
        e.minutes = minutesBetween(e.startedAt, e.endedAt);
      } else if (new Date(e.startedAt).getTime() > Date.now()) {
        throw new BadRequestException('A running timer cannot start in the future');
      }
      await m.save(e);
      return this.one(user.id, e, m);
    });
  }

  private async throwBilled(m: EntityManager, userId: string, invoiceId: string, action: string): Promise<never> {
    const inv = await m.findOne(Invoice, { select: { id: true, number: true }, where: { id: invoiceId, userId } });
    throw new ConflictException(`This time entry is billed on invoice ${inv?.number ?? invoiceId}. Remove it from the draft invoice (or delete the draft) to ${action}.`);
  }

  async remove(user: User, id: string): Promise<OkResponse> {
    await this.db.write(async (m) => {
      const e = await findOwned(m, TimeEntry, user.id, id, 'Time entry');
      if (e.invoiceId) await this.throwBilled(m, user.id, e.invoiceId, 'delete it');
      await m.delete(TimeEntry, { id: e.id, userId: user.id });
    });
    return { ok: true };
  }

  async running(user: User): Promise<TimeEntryView | null> {
    const e = await this.entries.findOne({ where: { userId: user.id, endedAt: IsNull() }, order: { startedAt: 'DESC' } });
    return e ? this.one(user.id, e) : null;
  }

  /** Stops every running timer of the user; returns the most recent one stopped. */
  private async stopRunning(m: EntityManager, userId: string): Promise<TimeEntry | null> {
    const running = await m.find(TimeEntry, { where: { userId, endedAt: IsNull() }, order: { startedAt: 'DESC' } });
    const now = new Date().toISOString();
    for (const e of running) {
      e.endedAt = now < e.startedAt ? e.startedAt : now;
      e.minutes = minutesBetween(e.startedAt, e.endedAt);
      await m.save(e);
    }
    return running[0] ?? null;
  }

  async start(user: User, dto: StartTimerDto): Promise<TimeEntryView> {
    return this.db.write(async (m) => {
      const links = await this.resolveLinks(m, user.id, dto);
      await this.stopRunning(m, user.id);
      const e = m.create(TimeEntry, {
        userId: user.id,
        description: cleanText(dto.description),
        ...links,
        startedAt: new Date().toISOString(),
        endedAt: null,
        minutes: 0,
        billable: dto.billable ?? true,
      });
      await m.save(e);
      return this.one(user.id, e, m);
    });
  }

  async stop(user: User): Promise<TimeEntryView | null> {
    return this.db.write(async (m) => {
      const e = await this.stopRunning(m, user.id);
      return e ? this.one(user.id, e, m) : null;
    });
  }
}
