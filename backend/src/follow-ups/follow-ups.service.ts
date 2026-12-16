import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { findOwned } from '../common/database/owned';
import type { FollowUpChannel } from '../common/enums';
import type { OkResponse } from '../common/types';
import { idsOf } from '../common/utils/sql';
import { localClock, parseUserTimestamp, safeTimezone } from '../common/utils/time';
import { Prospect } from '../prospects/prospect.entity';
import type { User } from '../users/user.entity';
import { FollowUp } from './follow-up.entity';
import { CreateFollowUpDto, FollowUpQueryDto, UpdateFollowUpDto } from './follow-ups.dto';

export interface FollowUpView {
  id: string;
  prospectId: string;
  prospectName: string;
  title: string;
  channel: FollowUpChannel;
  dueAt: string;
  done: boolean;
  completedAt: string | null;
  createdAt: string;
}

/** A follow-up given as a bare date is due at 09:00 local time (as the copilot assumes too). */
const DEFAULT_FOLLOW_UP_MINUTES = 9 * 60;

@Injectable()
export class FollowUpsService {
  constructor(
    private readonly db: DbService,
    @InjectRepository(FollowUp) private readonly followUps: Repository<FollowUp>,
  ) {}

  async present(userId: string, rows: FollowUp[], manager: EntityManager = this.db.manager): Promise<FollowUpView[]> {
    if (!rows.length) return [];
    const prospectIds = idsOf(rows, (f) => f.prospectId);
    const prospects = await manager.find(Prospect, { select: { id: true, name: true }, where: { userId, id: In(prospectIds) } });
    const names = new Map(prospects.map((p) => [p.id, p.name]));
    return rows.map((f) => ({
      id: f.id,
      prospectId: f.prospectId,
      prospectName: names.get(f.prospectId) ?? '',
      title: f.title,
      channel: f.channel,
      dueAt: f.dueAt,
      done: !!f.done,
      completedAt: f.completedAt,
      createdAt: f.createdAt,
    }));
  }

  /**
   * Filters: `pending` (not done, default), `done`, `overdue` (pending and due before now),
   * `today` (pending and due within today in the user's timezone, earlier-today items included), `all`.
   */
  async list(user: User, q: FollowUpQueryDto, limit?: number): Promise<FollowUpView[]> {
    const status = q.status ?? 'pending';
    const clock = localClock(user.timezone);
    const qb = this.followUps.createQueryBuilder('f').where('f.userId = :userId', { userId: user.id });
    if (q.prospectId) qb.andWhere('f.prospectId = :prospectId', { prospectId: q.prospectId });
    if (status === 'pending') qb.andWhere('f.done = 0');
    else if (status === 'done') qb.andWhere('f.done = 1');
    else if (status === 'overdue') qb.andWhere('f.done = 0 AND f.dueAt < :now', { now: clock.nowIso });
    else if (status === 'today')
      qb.andWhere('f.done = 0 AND f.dueAt >= :start AND f.dueAt < :end', { start: clock.startOfToday.toISOString(), end: clock.startOfTomorrow.toISOString() });
    qb.orderBy('f.dueAt', 'ASC').addOrderBy('f.createdAt', 'ASC');
    if (limit) qb.take(limit);
    return this.present(user.id, await qb.getMany());
  }

  async listForProspect(userId: string, prospectId: string): Promise<FollowUpView[]> {
    const rows = await this.followUps.find({ where: { userId, prospectId }, order: { done: 'ASC', dueAt: 'ASC' } });
    return this.present(userId, rows);
  }

  async create(user: User, dto: CreateFollowUpDto): Promise<FollowUpView> {
    return this.db.write(async (m) => {
      await findOwned(m, Prospect, user.id, dto.prospectId, 'Prospect');
      const f = m.create(FollowUp, {
        userId: user.id,
        prospectId: dto.prospectId,
        title: dto.title.trim(),
        channel: dto.channel ?? 'email',
        dueAt: parseUserTimestamp(dto.dueAt, safeTimezone(user.timezone), DEFAULT_FOLLOW_UP_MINUTES),
        done: false,
        completedAt: null,
      });
      await m.save(f);
      return (await this.present(user.id, [f], m))[0];
    });
  }

  async update(user: User, id: string, dto: UpdateFollowUpDto): Promise<FollowUpView> {
    return this.db.write(async (m) => {
      const f = await findOwned(m, FollowUp, user.id, id, 'Follow-up');
      if (dto.title !== undefined) f.title = dto.title.trim();
      if (dto.channel !== undefined) f.channel = dto.channel;
      if (dto.dueAt !== undefined) f.dueAt = parseUserTimestamp(dto.dueAt, safeTimezone(user.timezone), DEFAULT_FOLLOW_UP_MINUTES);
      if (dto.done !== undefined && dto.done !== !!f.done) {
        f.done = dto.done;
        f.completedAt = dto.done ? new Date().toISOString() : null;
      }
      await m.save(f);
      return (await this.present(user.id, [f], m))[0];
    });
  }

  async remove(user: User, id: string): Promise<OkResponse> {
    await this.db.write(async (m) => {
      const f = await findOwned(m, FollowUp, user.id, id, 'Follow-up');
      await m.delete(FollowUp, { id: f.id, userId: user.id });
    });
    return { ok: true };
  }
}
