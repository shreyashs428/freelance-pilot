import { EntityManager } from 'typeorm';
import { SavedView } from './saved-view.entity';

/** Saved-view filter keys that hold the id of a record. */
export type LinkedFilterKey = 'projectId' | 'prospectId';

/**
 * Keeps saved views pointing at live records, inside the caller's transaction: when a record is
 * merged into another (`toId`) the views follow it; when it is deleted (`toId` null) the filter is
 * dropped, so the view keeps its other filters instead of showing an empty list for ever.
 * Returns the number of views changed.
 */
export async function relinkViewFilters(m: EntityManager, userId: string, key: LinkedFilterKey, fromId: string, toId: string | null): Promise<number> {
  const views = await m.find(SavedView, { where: { userId } });
  const now = new Date().toISOString();
  let changed = 0;
  for (const v of views) {
    if (v.filters?.[key] !== fromId) continue;
    const filters = { ...v.filters };
    if (toId) filters[key] = toId;
    else delete filters[key];
    await m.update(SavedView, { id: v.id, userId }, { filters, updatedAt: now });
    changed++;
  }
  return changed;
}
