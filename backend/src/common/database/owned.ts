import { NotFoundException } from '@nestjs/common';
import { EntityManager, EntityTarget, FindOptionsWhere, In, ObjectLiteral } from 'typeorm';

/** Loads a row owned by `userId` or throws 404 (never 403: other users' ids simply don't exist). */
export async function findOwned<T extends ObjectLiteral & { id: string; userId: string }>(
  manager: EntityManager,
  entity: EntityTarget<T>,
  userId: string,
  id: string | null | undefined,
  label: string,
): Promise<T> {
  const row = id ? await manager.findOne(entity, { where: { id, userId } as FindOptionsWhere<T> }) : null;
  if (!row) throw new NotFoundException(`${label} not found`);
  return row;
}

/** Ensures every id belongs to the user (404 naming the first missing one otherwise). */
export async function assertAllOwned<T extends ObjectLiteral & { id: string; userId: string }>(
  manager: EntityManager,
  entity: EntityTarget<T>,
  userId: string,
  ids: string[],
  label: string,
): Promise<T[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const rows = await manager.find(entity, { where: { id: In(unique), userId } as FindOptionsWhere<T> });
  if (rows.length !== unique.length) throw new NotFoundException(`${label} not found`);
  return rows;
}
