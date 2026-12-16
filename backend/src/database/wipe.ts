import { EntityManager, EntityTarget } from 'typeorm';
import { AgentMemory } from '../ai/agent-memory.entity';
import { ChatMessage } from '../ai/chat-message.entity';
import { Conversation } from '../ai/conversation.entity';
import { FollowUp } from '../follow-ups/follow-up.entity';
import { Invoice, InvoiceItem } from '../invoices/invoice.entity';
import { KnowledgeDoc } from '../knowledge/knowledge-doc.entity';
import { RagTombstone } from '../knowledge/rag-tombstone.entity';
import { addTombstones } from '../knowledge/tombstones';
import { NotificationRead } from '../notifications/notification-read.entity';
import { Project } from '../projects/project.entity';
import { Activity } from '../prospects/activity.entity';
import { Prospect } from '../prospects/prospect.entity';
import { Task } from '../tasks/task.entity';
import { TimeEntry } from '../time-entries/time-entry.entity';
import { SavedView } from '../views/saved-view.entity';

/**
 * Deletes all of a user's data (not the user row), children before parents.
 * With `tombstones` (the default) indexed rows are recorded so the RAG index learns what disappeared;
 * account deletion passes `false` and removes the user's tombstones too.
 */
export async function wipeUserData(m: EntityManager, userId: string, opts: { tombstones?: boolean } = {}): Promise<void> {
  const tombstones = opts.tombstones ?? true;
  const pick = async (entity: EntityTarget<{ id: string; userId: string }>) =>
    tombstones ? (await m.find(entity, { select: { id: true }, where: { userId } })).map((r) => r.id) : [];
  const [docs, prospects, activities, tasks, projects] = await Promise.all([
    pick(KnowledgeDoc),
    pick(Prospect),
    pick(Activity),
    pick(Task),
    pick(Project),
  ]);
  await m.delete(ChatMessage, { userId });
  await m.delete(Conversation, { userId });
  await m.delete(AgentMemory, { userId });
  await m.delete(SavedView, { userId });
  await m.delete(NotificationRead, { userId });
  await m.delete(TimeEntry, { userId });
  await m.delete(InvoiceItem, { userId });
  await m.delete(Invoice, { userId });
  await m.createQueryBuilder().delete().from(Task).where('userId = :userId AND parentId IS NOT NULL', { userId }).execute();
  await m.delete(Task, { userId });
  await m.delete(KnowledgeDoc, { userId });
  await m.delete(FollowUp, { userId });
  await m.delete(Activity, { userId });
  await m.delete(Project, { userId });
  await m.delete(Prospect, { userId });
  if (tombstones) {
    await addTombstones(m, userId, 'doc', docs);
    await addTombstones(m, userId, 'prospect', prospects);
    await addTombstones(m, userId, 'activity', activities);
    await addTombstones(m, userId, 'task', tasks);
    await addTombstones(m, userId, 'project', projects);
  } else {
    await m.delete(RagTombstone, { userId });
  }
}
