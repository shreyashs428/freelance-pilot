import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, Repository } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { assertAllOwned, findOwned } from '../common/database/owned';
import { TASK_STATUSES, type TaskStatus } from '../common/enums';
import type { OkResponse } from '../common/types';
import { idsOf, orderCase, whereContains } from '../common/utils/sql';
import { cleanText, normalizeTags } from '../common/utils/text';
import { addDays, localClock } from '../common/utils/time';
import { addTombstones } from '../knowledge/tombstones';
import { Project } from '../projects/project.entity';
import { Prospect } from '../prospects/prospect.entity';
import { entryMinutes } from '../time-entries/time-math';
import { TimeEntry } from '../time-entries/time-entry.entity';
import type { User } from '../users/user.entity';
import { Task } from './task.entity';
import { CreateTaskDto, ReorderTasksDto, TaskQueryDto, UpdateTaskDto } from './tasks.dto';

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
    const [projects, prospects, subs, finished, running] = await Promise.all([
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
    ]);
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
      else if (q.due === 'week') qb.andWhere('t.dueDate >= :today AND t.dueDate <= :end', { today, end: addDays(today, 6) });
      else qb.andWhere('t.dueDate IS NULL');
    }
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
    return this.db.write(async (m) => {
      await this.checkLinks(m, user.id, dto);
      if (dto.parentId) await this.checkParent(m, user.id, dto.parentId);
      const status = dto.status ?? 'todo';
      const now = new Date().toISOString();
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
        completedAt: status === 'done' ? now : null,
        createdAt: now,
        updatedAt: now,
      });
      await m.save(task);
      return this.presentOne(user.id, task, m);
    });
  }

  async update(user: User, id: string, dto: UpdateTaskDto): Promise<TaskView> {
    return this.db.write(async (m) => {
      const task = await findOwned(m, Task, user.id, id, 'Task');
      await this.checkLinks(m, user.id, dto);
      if (dto.parentId !== undefined && dto.parentId !== task.parentId && dto.parentId) await this.checkParent(m, user.id, dto.parentId, task.id);
      if (dto.title !== undefined) task.title = dto.title.trim();
      if (dto.description !== undefined) task.description = cleanText(dto.description);
      if (dto.priority !== undefined) task.priority = dto.priority;
      if (dto.dueDate !== undefined) task.dueDate = dto.dueDate;
      if (dto.estimateMinutes !== undefined) task.estimateMinutes = dto.estimateMinutes;
      if (dto.projectId !== undefined) task.projectId = dto.projectId;
      if (dto.prospectId !== undefined) task.prospectId = dto.prospectId;
      if (dto.tags !== undefined) task.tags = normalizeTags(dto.tags);
      const parentChanged = dto.parentId !== undefined && dto.parentId !== task.parentId;
      if (parentChanged) task.parentId = dto.parentId ?? null;
      const statusChanged = dto.status !== undefined && dto.status !== task.status;
      if (statusChanged) {
        task.status = dto.status!;
        task.completedAt = task.status === 'done' ? new Date().toISOString() : null;
      }
      if (statusChanged || parentChanged) task.position = await this.nextPosition(m, user.id, task.status, task.parentId);
      task.updatedAt = new Date().toISOString();
      await m.save(task);
      return this.presentOne(user.id, task, m);
    });
  }

  async remove(user: User, id: string): Promise<OkResponse> {
    await this.db.write(async (m) => {
      const task = await findOwned(m, Task, user.id, id, 'Task');
      const subs = await m.find(Task, { select: { id: true }, where: { userId: user.id, parentId: task.id } });
      const ids = [task.id, ...subs.map((s) => s.id)];
      await m.update(TimeEntry, { userId: user.id, taskId: In(ids) }, { taskId: null });
      if (subs.length) await m.delete(Task, { userId: user.id, id: In(subs.map((s) => s.id)) });
      await m.delete(Task, { userId: user.id, id: task.id });
      await addTombstones(m, user.id, 'task', ids);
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
        Object.assign(task, patch);
        await m.update(Task, { id: task.id, userId: user.id }, patch);
      }
    });
    return { ok: true };
  }
}
