import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, Not, Repository } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { UNICODE_LOWER } from '../database/sql-functions';
import { assertAllOwned, findOwned } from '../common/database/owned';
import { TASK_STATUSES, type TaskStatus } from '../common/enums';
import type { OkResponse } from '../common/types';
import { idsOf, orderCase, whereContains } from '../common/utils/sql';
import { cleanText, likePattern, normalizeTags } from '../common/utils/text';
import { addDays, localClock, startOfWeek } from '../common/utils/time';
import { addTombstones } from '../knowledge/tombstones';
import { Project } from '../projects/project.entity';
import { Prospect } from '../prospects/prospect.entity';
import { entryMinutes } from '../time-entries/time-math';
import { TimeEntry } from '../time-entries/time-entry.entity';
import type { User } from '../users/user.entity';
import { Task } from './task.entity';
import { describeRecurrence, nextOccurrence, normalizeRecurrence, pinRecurrence, type Recurrence } from './recurrence';
import { BulkTasksDto, CreateTaskDto, RecurrenceDto, ReorderTasksDto, TaskQueryDto, UpdateTaskDto } from './tasks.dto';

export interface TaskView {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: Task['priority'];
  dueDate: string | null;
  estimateMinutes: number | null;
  projectId: string | null;
  prospectId: string | null;
  parentId: string | null;
  tags: string[];
  position: number;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  projectName: string | null;
  prospectName: string | null;
  subtaskCount: number;
  subtaskDoneCount: number;
  trackedMinutes: number;
  recurrence: Recurrence | null;
  /** e.g. "Every 2 weeks on Mon, Thu" (null when not repeating). */
  recurrenceLabel: string | null;
  /** The occurrence created when this one was completed. */
  nextOccurrence: { id: string; dueDate: string | null } | null;
}

export interface BulkTasksResult {
  ok: true;
  updated: number;
  deleted: number;
  /** Next occurrences created by completing recurring tasks. */
  spawned: number;
  tasks: TaskView[];
}

export const TASK_STATUS_ORDER = orderCase('t.status', TASK_STATUSES);

@Injectable()
export class TasksService {
  constructor(
    private readonly db: DbService,
    @InjectRepository(Task) private readonly tasks: Repository<Task>,
  ) {}

  // ------------------------------------------------------------------ presentation

  /** Adds the denormalised display fields with one grouped query per field (no N+1). */
  async present(userId: string, rows: Task[], manager: EntityManager = this.db.manager): Promise<TaskView[]> {
    if (!rows.length) return [];
    const ids = rows.map((t) => t.id);
    const projectIds = idsOf(rows, (t) => t.projectId);
    const prospectIds = idsOf(rows, (t) => t.prospectId);
    const nextIds = idsOf(rows, (t) => t.nextOccurrenceId);
    const [projects, prospects, subs, finished, running, nexts] = await Promise.all([
      projectIds.length ? manager.find(Project, { select: { id: true, name: true }, where: { userId, id: In(projectIds) } }) : [],
      prospectIds.length ? manager.find(Prospect, { select: { id: true, name: true }, where: { userId, id: In(prospectIds) } }) : [],
      manager
        .createQueryBuilder(Task, 's')
        .select('s.parentId', 'parentId')
        .addSelect('COUNT(*)', 'total')
        .addSelect(`SUM(CASE WHEN s.status = 'done' THEN 1 ELSE 0 END)`, 'done')
        .where('s.userId = :userId AND s.parentId IN (:...ids)', { userId, ids })
        .groupBy('s.parentId')
        .getRawMany<{ parentId: string; total: number; done: number }>(),
      manager
        .createQueryBuilder(TimeEntry, 'e')
        .select('e.taskId', 'taskId')
        .addSelect('SUM(e.minutes)', 'minutes')
        .where('e.userId = :userId AND e.taskId IN (:...ids) AND e.endedAt IS NOT NULL', { userId, ids })
        .groupBy('e.taskId')
        .getRawMany<{ taskId: string; minutes: number }>(),
      manager.find(TimeEntry, { where: { userId, taskId: In(ids), endedAt: IsNull() } }),
      nextIds.length ? manager.find(Task, { select: { id: true, dueDate: true }, where: { userId, id: In(nextIds) } }) : [],
    ]);
    const nextDue = new Map(nexts.map((n) => [n.id, n.dueDate]));
    const projectName = new Map(projects.map((p) => [p.id, p.name]));
    const prospectName = new Map(prospects.map((p) => [p.id, p.name]));
    const subMap = new Map(subs.map((s) => [s.parentId, s]));
    const tracked = new Map<string, number>(finished.map((f) => [f.taskId, Number(f.minutes) || 0]));
    const now = new Date();
    for (const e of running) if (e.taskId) tracked.set(e.taskId, (tracked.get(e.taskId) ?? 0) + entryMinutes(e, now));
    return rows.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      status: t.status,
      priority: t.priority,
      dueDate: t.dueDate,
      estimateMinutes: t.estimateMinutes,
      projectId: t.projectId,
      prospectId: t.prospectId,
      parentId: t.parentId,
      tags: t.tags ?? [],
      position: Number(t.position),
      completedAt: t.completedAt,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      projectName: t.projectId ? (projectName.get(t.projectId) ?? null) : null,
      prospectName: t.prospectId ? (prospectName.get(t.prospectId) ?? null) : null,
      subtaskCount: Number(subMap.get(t.id)?.total ?? 0),
      subtaskDoneCount: Number(subMap.get(t.id)?.done ?? 0),
      trackedMinutes: tracked.get(t.id) ?? 0,
      recurrence: t.recurrence ?? null,
      recurrenceLabel: t.recurrence ? describeRecurrence(t.recurrence) : null,
      nextOccurrence: t.nextOccurrenceId && nextDue.has(t.nextOccurrenceId) ? { id: t.nextOccurrenceId, dueDate: nextDue.get(t.nextOccurrenceId) ?? null } : null,
    }));
  }

  async presentOne(userId: string, task: Task, manager?: EntityManager): Promise<TaskView> {
    return (await this.present(userId, [task], manager))[0];
  }

  // ------------------------------------------------------------------ queries

  async list(user: User, q: TaskQueryDto): Promise<TaskView[]> {
    const qb = this.tasks.createQueryBuilder('t').where('t.userId = :userId', { userId: user.id });
    if (q.parentId) qb.andWhere('t.parentId = :parentId', { parentId: q.parentId });
    else qb.andWhere('t.parentId IS NULL');
    if (q.status) qb.andWhere('t.status = :status', { status: q.status });
    if (q.priority) qb.andWhere('t.priority = :priority', { priority: q.priority });
    if (q.projectId) qb.andWhere('t.projectId = :projectId', { projectId: q.projectId });
    if (q.prospectId) qb.andWhere('t.prospectId = :prospectId', { prospectId: q.prospectId });
    if (q.includeDone === false) qb.andWhere(`t.status != 'done'`);
    if (q.due) {
      const { today } = localClock(user.timezone);
      if (q.due === 'today') qb.andWhere('t.dueDate = :today', { today });
      else if (q.due === 'overdue') qb.andWhere(`t.dueDate < :today AND t.status != 'done'`, { today });
      // "This week": from today to Sunday (weeks start on Monday, like the dashboard and calendar).
      else if (q.due === 'week') qb.andWhere('t.dueDate >= :today AND t.dueDate <= :end', { today, end: addDays(startOfWeek(today), 6) });
      else qb.andWhere('t.dueDate IS NULL');
    }
    if (q.recurring === true) qb.andWhere('t.recurrence IS NOT NULL');
    else if (q.recurring === false) qb.andWhere('t.recurrence IS NULL');
    if (q.tag?.trim()) qb.andWhere(`${UNICODE_LOWER}(t.tags) LIKE :tag ESCAPE '\\'`, { tag: likePattern(JSON.stringify(q.tag.trim())) });
    whereContains(qb, ['t.title', 't.description'], q.q);
    qb.orderBy(TASK_STATUS_ORDER, 'ASC').addOrderBy('t.position', 'ASC').addOrderBy('t.createdAt', 'ASC');
    return this.present(user.id, await qb.getMany());
  }

  async get(user: User, id: string): Promise<TaskView & { subtasks: TaskView[] }> {
    const task = await findOwned(this.db.manager, Task, user.id, id, 'Task');
    const subs = await this.tasks.find({ where: { userId: user.id, parentId: task.id }, order: { position: 'ASC', createdAt: 'ASC' } });
    const [view, subtasks] = await Promise.all([this.presentOne(user.id, task), this.present(user.id, subs)]);
    return { ...view, subtasks };
  }

  /** Top-level tasks linked to a prospect/project, board order (used by detail pages). */
  async listLinked(userId: string, where: { prospectId?: string; projectId?: string }): Promise<TaskView[]> {
    const qb = this.tasks.createQueryBuilder('t').where('t.userId = :userId AND t.parentId IS NULL', { userId });
    if (where.prospectId) qb.andWhere('t.prospectId = :prospectId', { prospectId: where.prospectId });
    if (where.projectId) qb.andWhere('t.projectId = :projectId', { projectId: where.projectId });
    qb.orderBy(TASK_STATUS_ORDER, 'ASC').addOrderBy('t.position', 'ASC').addOrderBy('t.createdAt', 'ASC');
    return this.present(userId, await qb.getMany());
  }

  // ------------------------------------------------------------------ writes

  private async nextPosition(m: EntityManager, userId: string, status: TaskStatus, parentId: string | null): Promise<number> {
    const qb = m
      .createQueryBuilder(Task, 't')
      .select('MAX(t.position)', 'max')
      .where('t.userId = :userId AND t.status = :status', { userId, status });
    if (parentId) qb.andWhere('t.parentId = :parentId', { parentId });
    else qb.andWhere('t.parentId IS NULL');
    const row = await qb.getRawOne<{ max: number | null }>();
    return row?.max === null || row?.max === undefined ? 0 : Math.floor(Number(row.max)) + 1;
  }

  private async checkLinks(m: EntityManager, userId: string, dto: { projectId?: string | null; prospectId?: string | null }): Promise<void> {
    if (dto.projectId) await findOwned(m, Project, userId, dto.projectId, 'Project');
    if (dto.prospectId) await findOwned(m, Prospect, userId, dto.prospectId, 'Prospect');
  }

  private async checkParent(m: EntityManager, userId: string, parentId: string, selfId?: string): Promise<void> {
    if (selfId && parentId === selfId) throw new BadRequestException('A task cannot be its own parent');
    const parent = await findOwned(m, Task, userId, parentId, 'Parent task');
    if (parent.parentId) throw new BadRequestException('Subtasks cannot have their own subtasks');
    if (selfId) {
      const children = await m.count(Task, { where: { userId, parentId: selfId } });
      if (children > 0) throw new BadRequestException('A task with subtasks cannot become a subtask');
    }
  }

  async create(user: User, dto: CreateTaskDto): Promise<TaskView> {
    return this.db.write(async (m) => this.presentOne(user.id, await this.createIn(m, user, dto), m));
  }

  /**
   * Inserts a task inside an open transaction (also used by CSV import, which may pass the completion
   * time of a task that is created done, so an export → import round trip keeps it).
   */
  async createIn(m: EntityManager, user: User, dto: CreateTaskDto, opts: { completedAt?: string } = {}): Promise<Task> {
    await this.checkLinks(m, user.id, dto);
    if (dto.parentId) await this.checkParent(m, user.id, dto.parentId);
    const status = dto.status ?? 'todo';
    const now = new Date().toISOString();
    const recurrence = this.ruleFor(dto.recurrence, dto.dueDate ?? null, dto.parentId ?? null);
    const task = m.create(Task, {
      userId: user.id,
      title: dto.title.trim(),
      description: cleanText(dto.description),
      status,
      priority: dto.priority ?? 'medium',
      dueDate: dto.dueDate ?? null,
      estimateMinutes: dto.estimateMinutes ?? null,
      projectId: dto.projectId ?? null,
      prospectId: dto.prospectId ?? null,
      parentId: dto.parentId ?? null,
      tags: normalizeTags(dto.tags),
      position: await this.nextPosition(m, user.id, status, dto.parentId ?? null),
      completedAt: status === 'done' ? (opts.completedAt ?? now) : null,
      recurrence,
      nextOccurrenceId: null,
      createdAt: now,
      updatedAt: now,
    });
    await m.save(task);
    return task;
  }

  /** Validates and normalises a repeat rule (null/undefined → no rule). */
  private ruleFor(input: RecurrenceDto | null | undefined, dueDate: string | null, parentId: string | null): Recurrence | null {
    if (!input) return null;
    if (parentId) throw new BadRequestException('Subtasks cannot repeat; set the repeat rule on the parent task');
    const rule = normalizeRecurrence(input, dueDate);
    if (rule.until && dueDate && rule.until < dueDate) throw new BadRequestException('recurrence.until must be on or after the due date');
    return rule;
  }

  async update(user: User, id: string, dto: UpdateTaskDto): Promise<TaskView> {
    return this.db.write(async (m) => {
      const task = await findOwned(m, Task, user.id, id, 'Task');
      await this.checkLinks(m, user.id, dto);
      if (dto.parentId !== undefined && dto.parentId !== task.parentId && dto.parentId) await this.checkParent(m, user.id, dto.parentId, task.id);
      await this.applyPatch(m, user, task, dto);
      return this.presentOne(user.id, task, m);
    });
  }

  /** Applies a validated patch to a loaded task (inside the caller's transaction) and saves it. */
  async applyPatch(m: EntityManager, user: User, task: Task, dto: UpdateTaskDto & { addTags?: string[] }): Promise<{ spawned: Task | null }> {
    if (dto.title !== undefined) task.title = dto.title.trim();
    if (dto.description !== undefined) task.description = cleanText(dto.description);
    if (dto.priority !== undefined) task.priority = dto.priority;
    if (dto.dueDate !== undefined) task.dueDate = dto.dueDate;
    if (dto.estimateMinutes !== undefined) task.estimateMinutes = dto.estimateMinutes;
    if (dto.projectId !== undefined && dto.projectId !== task.projectId) {
      task.projectId = dto.projectId;
      // Time already logged on the task with no project of its own now counts for the project on
      // every screen (project card, budget, unbilled time), not only where it is resolved via the task.
      if (dto.projectId) await m.update(TimeEntry, { userId: user.id, taskId: task.id, projectId: IsNull() }, { projectId: dto.projectId });
    }
    if (dto.prospectId !== undefined) task.prospectId = dto.prospectId;
    if (dto.tags !== undefined) task.tags = normalizeTags(dto.tags);
    if (dto.addTags?.length) task.tags = normalizeTags([...(task.tags ?? []), ...dto.addTags]);
    const parentChanged = dto.parentId !== undefined && dto.parentId !== task.parentId;
    if (parentChanged) task.parentId = dto.parentId ?? null;
    if (dto.recurrence !== undefined) task.recurrence = this.ruleFor(dto.recurrence, task.dueDate, task.parentId);
    else if (task.recurrence && task.parentId) throw new BadRequestException('A repeating task cannot become a subtask; stop the repeat first');
    else if (task.recurrence?.until && task.dueDate && task.recurrence.until < task.dueDate) throw new BadRequestException('The due date is after the repeat rule’s end date');
    const previous = task.status;
    const statusChanged = dto.status !== undefined && dto.status !== task.status;
    if (statusChanged) {
      task.status = dto.status!;
      task.completedAt = task.status === 'done' ? new Date().toISOString() : null;
    }
    if (statusChanged || parentChanged) task.position = await this.nextPosition(m, user.id, task.status, task.parentId);
    task.updatedAt = new Date().toISOString();
    const spawned = statusChanged ? await this.onStatusChange(m, user, task, previous) : null;
    await m.save(task);
    return { spawned };
  }

  /**
   * Recurring tasks: completing one creates the next occurrence (once); reopening it removes that
   * occurrence again if it was never touched (so "Undo" after completing leaves no stray copy).
   */
  private async onStatusChange(m: EntityManager, user: User, task: Task, previous: TaskStatus): Promise<Task | null> {
    if (task.status === 'done' && previous !== 'done') return this.spawnNext(m, user, task);
    if (previous === 'done' && task.status !== 'done' && task.nextOccurrenceId) {
      const next = await m.findOne(Task, { where: { userId: user.id, id: task.nextOccurrenceId } });
      if (next && next.status === 'todo' && next.updatedAt === next.createdAt) {
        const tracked = await m.count(TimeEntry, { where: { userId: user.id, taskId: next.id } });
        const subs = await m.find(Task, { where: { userId: user.id, parentId: next.id } });
        if (!tracked && subs.every((s) => s.status === 'todo' && s.updatedAt === s.createdAt)) {
          const ids = [next.id, ...subs.map((x) => x.id)];
          if (subs.length) await m.delete(Task, { userId: user.id, id: In(subs.map((x) => x.id)) });
          await m.delete(Task, { userId: user.id, id: next.id });
          await addTombstones(m, user.id, 'task', ids);
          task.nextOccurrenceId = null;
        }
      } else if (!next) task.nextOccurrenceId = null;
    }
    return null;
  }

  private async spawnNext(m: EntityManager, user: User, task: Task): Promise<Task | null> {
    if (!task.recurrence || task.parentId || task.nextOccurrenceId) return null;
    const { today } = localClock(user.timezone);
    // A monthly rule made without a due date gets its day of the month now, so the series keeps it
    // (otherwise a task first done on the 31st slides to the 28th after February and stays there).
    const rule = pinRecurrence(task.recurrence, task.dueDate ?? today);
    task.recurrence = rule;
    const dueDate = nextOccurrence(rule, task.dueDate, today);
    if (!dueDate) return null;
    const now = new Date().toISOString();
    const next = m.create(Task, {
      userId: user.id,
      title: task.title,
      description: task.description,
      status: 'todo',
      priority: task.priority,
      dueDate,
      estimateMinutes: task.estimateMinutes,
      projectId: task.projectId,
      prospectId: task.prospectId,
      parentId: null,
      tags: [...(task.tags ?? [])],
      position: await this.nextPosition(m, user.id, 'todo', null),
      completedAt: null,
      recurrence: task.recurrence,
      nextOccurrenceId: null,
      createdAt: now,
      updatedAt: now,
    });
    await m.save(next);
    // Carry the checklist over, unticked.
    const subs = await m.find(Task, { where: { userId: user.id, parentId: task.id }, order: { position: 'ASC', createdAt: 'ASC' } });
    let pos = 0;
    for (const sub of subs) {
      await m.save(
        m.create(Task, {
          userId: user.id,
          title: sub.title,
          description: sub.description,
          status: 'todo',
          priority: sub.priority,
          dueDate: null,
          estimateMinutes: sub.estimateMinutes,
          projectId: next.projectId,
          prospectId: next.prospectId,
          parentId: next.id,
          tags: [...(sub.tags ?? [])],
          position: pos++,
          completedAt: null,
          recurrence: null,
          nextOccurrenceId: null,
          createdAt: now,
          updatedAt: now,
        }),
      );
    }
    task.nextOccurrenceId = next.id;
    return next;
  }

  /** One transaction for many tasks: the same patch for all, or delete them all. */
  async bulk(user: User, dto: BulkTasksDto): Promise<BulkTasksResult> {
    const ids = [...new Set(dto.ids)];
    if (dto.action === 'delete') {
      const deleted = await this.db.write(async (m) => {
        await assertAllOwned(m, Task, user.id, ids, 'Task');
        return this.deleteMany(m, user.id, ids);
      });
      return { ok: true, updated: 0, deleted, spawned: 0, tasks: [] };
    }
    const patch = dto.patch ?? {};
    if (!Object.values(patch).some((v) => v !== undefined)) throw new BadRequestException('patch must change at least one field');
    return this.db.write(async (m) => {
      const rows = await assertAllOwned(m, Task, user.id, ids, 'Task');
      await this.checkLinks(m, user.id, patch);
      let spawned = 0;
      const order = new Map(ids.map((id, i) => [id, i]));
      rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
      for (const task of rows) {
        const res = await this.applyPatch(m, user, task, patch);
        if (res.spawned) spawned += 1;
      }
      return { ok: true as const, updated: rows.length, deleted: 0, spawned, tasks: await this.present(user.id, rows, m) };
    });
  }

  /** Deletes tasks with their subtasks, unlinks their time and clears dangling occurrence links. Returns the count removed. */
  private async deleteMany(m: EntityManager, userId: string, ids: string[]): Promise<number> {
    const subs = await m.find(Task, { select: { id: true }, where: { userId, parentId: In(ids) } });
    const all = [...new Set([...ids, ...subs.map((s) => s.id)])];
    // Time that took its project from the task keeps that project once the task is gone (it would
    // otherwise drop out of the project and be billed at the default rate).
    const withProject = await m.find(Task, { select: { id: true, projectId: true }, where: { userId, id: In(all), projectId: Not(IsNull()) } });
    for (const t of withProject) await m.update(TimeEntry, { userId, taskId: t.id, projectId: IsNull() }, { projectId: t.projectId });
    await m.update(TimeEntry, { userId, taskId: In(all) }, { taskId: null });
    await m.update(Task, { userId, nextOccurrenceId: In(all) }, { nextOccurrenceId: null });
    const childIds = all.filter((id) => !ids.includes(id));
    if (childIds.length) await m.delete(Task, { userId, id: In(childIds) });
    await m.delete(Task, { userId, id: In(ids) });
    await addTombstones(m, userId, 'task', all);
    return all.length;
  }

  async remove(user: User, id: string): Promise<OkResponse> {
    await this.db.write(async (m) => {
      const task = await findOwned(m, Task, user.id, id, 'Task');
      await this.deleteMany(m, user.id, [task.id]);
    });
    return { ok: true };
  }

  async reorder(user: User, dto: ReorderTasksDto): Promise<OkResponse> {
    await this.db.write(async (m) => {
      const rows = await assertAllOwned(m, Task, user.id, dto.items.map((i) => i.id), 'Task');
      const byId = new Map(rows.map((r) => [r.id, r]));
      const now = new Date().toISOString();
      for (const item of dto.items) {
        const task = byId.get(item.id)!;
        const statusChanged = task.status !== item.status;
        if (!statusChanged && Number(task.position) === item.position) continue;
        const patch: Partial<Task> = { position: item.position, updatedAt: now };
        if (statusChanged) {
          patch.status = item.status;
          patch.completedAt = item.status === 'done' ? now : null;
        }
        const previous = task.status;
        Object.assign(task, patch);
        if (statusChanged) {
          await this.onStatusChange(m, user, task, previous);
          patch.nextOccurrenceId = task.nextOccurrenceId;
        }
        await m.update(Task, { id: task.id, userId: user.id }, patch);
      }
    });
    return { ok: true };
  }
}
