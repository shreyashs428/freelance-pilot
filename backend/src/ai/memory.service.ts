import { BadRequestException, Injectable } from '@nestjs/common';
import { DbService } from '../common/database/db.service';
import { findOwned } from '../common/database/owned';
import type { OkResponse } from '../common/types';
import { likePattern } from '../common/utils/text';
import { UNICODE_LOWER } from '../database/sql-functions';
import type { User } from '../users/user.entity';
import { AgentMemory, type MemoryCategory, type MemorySource } from './agent-memory.entity';
import { CreateMemoryDto, MemoryQueryDto, UpdateMemoryDto } from './memory.dto';
import { normalizeMemory, secretKind } from './memory-text';

export { normalizeMemory, secretKind };

export interface MemoryView {
  id: string;
  content: string;
  category: MemoryCategory;
  source: MemorySource;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A user keeps at most this many memories (the oldest unpinned one is replaced beyond it). */
export const MEMORY_LIMIT = 200;

function assertNoSecret(text: string): void {
  const kind = secretKind(text);
  if (kind) throw new BadRequestException(`Memories can't store ${kind}. Keep credentials and payment details out of the copilot.`);
}

@Injectable()
export class MemoryService {
  constructor(private readonly db: DbService) {}

  static toView(m: AgentMemory): MemoryView {
    return { id: m.id, content: m.content, category: m.category, source: m.source, pinned: !!m.pinned, createdAt: m.createdAt, updatedAt: m.updatedAt };
  }

  /** Pinned first, then most recently updated. */
  async list(user: User, q: MemoryQueryDto = {}): Promise<MemoryView[]> {
    const qb = this.db.manager.createQueryBuilder(AgentMemory, 'm').where('m.userId = :userId', { userId: user.id });
    if (q.category) qb.andWhere('m.category = :category', { category: q.category });
    if (q.q?.trim()) qb.andWhere(`${UNICODE_LOWER}(m.content) LIKE :q ESCAPE '\\'`, { q: likePattern(q.q.trim()) });
    const rows = await qb.orderBy('m.pinned', 'DESC').addOrderBy('m.updatedAt', 'DESC').addOrderBy('m.createdAt', 'DESC').getMany();
    return rows.map(MemoryService.toView);
  }

  /**
   * Creates a memory. Saying the same thing twice refreshes the existing memory instead of storing
   * a duplicate (`created: false`). Beyond `MEMORY_LIMIT`, the oldest unpinned memory is dropped.
   */
  async create(user: User, dto: CreateMemoryDto): Promise<MemoryView & { created: boolean }> {
    const content = dto.content.replace(/\s+/g, ' ').trim();
    assertNoSecret(content);
    const normalized = normalizeMemory(content);
    return this.db.write(async (m) => {
      const now = new Date().toISOString();
      const existing = await m.findOne(AgentMemory, { where: { userId: user.id, normalized } });
      if (existing) {
        existing.updatedAt = now;
        if (dto.category) existing.category = dto.category;
        if (dto.pinned !== undefined) existing.pinned = dto.pinned;
        await m.save(existing);
        return { ...MemoryService.toView(existing), created: false };
      }
      const count = await m.count(AgentMemory, { where: { userId: user.id } });
      if (count >= MEMORY_LIMIT) {
        const oldest = await m.findOne(AgentMemory, { where: { userId: user.id, pinned: false }, order: { updatedAt: 'ASC', createdAt: 'ASC' } });
        if (!oldest) throw new BadRequestException(`You can keep up to ${MEMORY_LIMIT} memories. Unpin or delete some first.`);
        await m.delete(AgentMemory, { userId: user.id, id: oldest.id });
      }
      const row = m.create(AgentMemory, {
        userId: user.id,
        content,
        normalized,
        category: dto.category ?? 'fact',
        source: dto.source ?? 'user',
        pinned: dto.pinned ?? false,
        createdAt: now,
        updatedAt: now,
      });
      await m.save(row);
      return { ...MemoryService.toView(row), created: true };
    });
  }

  async update(user: User, id: string, dto: UpdateMemoryDto): Promise<MemoryView> {
    return this.db.write(async (m) => {
      const row = await findOwned(m, AgentMemory, user.id, id, 'Memory');
      if (dto.content !== undefined) {
        const content = dto.content.replace(/\s+/g, ' ').trim();
        assertNoSecret(content);
        const normalized = normalizeMemory(content);
        const clash = await m.findOne(AgentMemory, { where: { userId: user.id, normalized } });
        if (clash && clash.id !== row.id) throw new BadRequestException('You already have this memory');
        row.content = content;
        row.normalized = normalized;
      }
      if (dto.category !== undefined) row.category = dto.category;
      if (dto.pinned !== undefined) row.pinned = dto.pinned;
      row.updatedAt = new Date().toISOString();
      await m.save(row);
      return MemoryService.toView(row);
    });
  }

  async remove(user: User, id: string): Promise<OkResponse> {
    await this.db.write(async (m) => {
      const row = await findOwned(m, AgentMemory, user.id, id, 'Memory');
      await m.delete(AgentMemory, { userId: user.id, id: row.id });
    });
    return { ok: true };
  }

  async clear(user: User): Promise<OkResponse & { deleted: number }> {
    const deleted = await this.db.write(async (m) => (await m.delete(AgentMemory, { userId: user.id })).affected ?? 0);
    return { ok: true, deleted };
  }
}
