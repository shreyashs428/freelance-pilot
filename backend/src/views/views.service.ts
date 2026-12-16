import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { DbService } from '../common/database/db.service';
import { findOwned } from '../common/database/owned';
import type { OkResponse } from '../common/types';
import type { User } from '../users/user.entity';
import { SavedView } from './saved-view.entity';
import { CreateViewDto, MAX_VIEWS_PER_SCOPE, UpdateViewDto, VIEW_FILTER_KEYS, ViewQueryDto, type ViewScope } from './views.dto';

export interface SavedViewView {
  id: string;
  scope: ViewScope;
  name: string;
  filters: Record<string, string>;
  position: number;
  createdAt: string;
  updatedAt: string;
}

const present = (v: SavedView): SavedViewView => ({
  id: v.id,
  scope: v.scope,
  name: v.name,
  filters: v.filters ?? {},
  position: Number(v.position),
  createdAt: v.createdAt,
  updatedAt: v.updatedAt,
});

/** Keeps known keys with non-empty string values (numbers/booleans are stringified); rejects unknown keys. */
export function cleanFilters(scope: ViewScope, raw: Record<string, unknown>): Record<string, string> {
  const allowed = VIEW_FILTER_KEYS[scope];
  const unknown = Object.keys(raw).filter((k) => !allowed.includes(k));
  if (unknown.length) throw new BadRequestException(`Unknown filter${unknown.length > 1 ? 's' : ''} for ${scope}: ${unknown.join(', ')}`);
  const out: Record<string, string> = {};
  for (const key of allowed) {
    const v = raw[key];
    if (v === undefined || v === null || v === '') continue;
    if (!['string', 'number', 'boolean'].includes(typeof v)) throw new BadRequestException(`Filter ${key} must be a string`);
    const s = String(v).trim();
    if (s.length > 200) throw new BadRequestException(`Filter ${key} is too long`);
    if (s) out[key] = s;
  }
  return out;
}

@Injectable()
export class ViewsService {
  constructor(private readonly db: DbService) {}

  async list(user: User, q: ViewQueryDto): Promise<SavedViewView[]> {
    const rows = await this.db.manager.find(SavedView, {
      where: { userId: user.id, ...(q.scope ? { scope: q.scope } : {}) },
      order: { scope: 'ASC', position: 'ASC', createdAt: 'ASC' },
    });
    return rows.map(present);
  }

  private async assertUniqueName(m: EntityManager, userId: string, scope: ViewScope, name: string, selfId?: string) {
    const rows = await m.find(SavedView, { select: { id: true, name: true }, where: { userId, scope } });
    if (rows.some((r) => r.id !== selfId && r.name.toLowerCase() === name.toLowerCase())) throw new ConflictException(`You already have a view called “${name}”`);
    return rows.length;
  }

  async create(user: User, dto: CreateViewDto): Promise<SavedViewView> {
    const filters = cleanFilters(dto.scope, dto.filters);
    return this.db.write(async (m) => {
      const count = await this.assertUniqueName(m, user.id, dto.scope, dto.name);
      if (count >= MAX_VIEWS_PER_SCOPE) throw new BadRequestException(`You can save up to ${MAX_VIEWS_PER_SCOPE} views here; delete one first`);
      const max = await m
        .createQueryBuilder(SavedView, 'v')
        .select('MAX(v.position)', 'max')
        .where('v.userId = :userId AND v.scope = :scope', { userId: user.id, scope: dto.scope })
        .getRawOne<{ max: number | null }>();
      const view = m.create(SavedView, { userId: user.id, scope: dto.scope, name: dto.name, filters, position: max?.max == null ? 0 : Math.floor(Number(max.max)) + 1 });
      await m.save(view);
      return present(view);
    });
  }

  async update(user: User, id: string, dto: UpdateViewDto): Promise<SavedViewView> {
    return this.db.write(async (m) => {
      const view = await findOwned(m, SavedView, user.id, id, 'View');
      if (dto.name !== undefined) {
        await this.assertUniqueName(m, user.id, view.scope, dto.name, view.id);
        view.name = dto.name;
      }
      if (dto.filters !== undefined) view.filters = cleanFilters(view.scope, dto.filters);
      if (dto.position !== undefined) view.position = dto.position;
      view.updatedAt = new Date().toISOString();
      await m.save(view);
      return present(view);
    });
  }

  async remove(user: User, id: string): Promise<OkResponse> {
    await this.db.write(async (m) => {
      const view = await findOwned(m, SavedView, user.id, id, 'View');
      await m.delete(SavedView, { userId: user.id, id: view.id });
    });
    return { ok: true };
  }
}
