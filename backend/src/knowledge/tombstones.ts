import { EntityManager } from 'typeorm';
import type { CorpusSourceType } from '../common/enums';
import { RagTombstone } from './rag-tombstone.entity';

export const corpusId = (sourceType: CorpusSourceType, entityId: string) => `${sourceType}:${entityId}`;

/** Records deleted corpus ids (inside the caller's transaction) for incremental RAG sync. */
export async function addTombstones(manager: EntityManager, userId: string, sourceType: CorpusSourceType, entityIds: string[]): Promise<void> {
  if (!entityIds.length) return;
  const deletedAt = new Date().toISOString();
  const rows = entityIds.map((id) => manager.create(RagTombstone, { userId, corpusId: corpusId(sourceType, id), deletedAt }));
  for (let i = 0; i < rows.length; i += 200) await manager.insert(RagTombstone, rows.slice(i, i + 200));
}
