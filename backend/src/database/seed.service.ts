import { randomBytes } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { EntityManager, EntityTarget, ObjectLiteral } from 'typeorm';
import { AgentMemory } from '../ai/agent-memory.entity';
import { NotificationRead } from '../notifications/notification-read.entity';
import { SavedView } from '../views/saved-view.entity';
import { ChatMessage } from '../ai/chat-message.entity';
import { Conversation } from '../ai/conversation.entity';
import { DbService } from '../common/database/db.service';
import { safeTimezone } from '../common/utils/time';
import { FollowUp } from '../follow-ups/follow-up.entity';
import { Invoice, InvoiceItem } from '../invoices/invoice.entity';
import { KnowledgeDoc } from '../knowledge/knowledge-doc.entity';
import { addTombstones } from '../knowledge/tombstones';
import { Project } from '../projects/project.entity';
import { Activity } from '../prospects/activity.entity';
import { Prospect } from '../prospects/prospect.entity';
import { Task } from '../tasks/task.entity';
import { TimeEntry } from '../time-entries/time-entry.entity';
import { User } from '../users/user.entity';
import { buildDemoData, DEMO_BILLING, DEMO_EMAIL, DEMO_NAME } from './seed/demo-data';

/** The server's own timezone (the app usually runs on the freelancer's machine). */
export function defaultDemoTimezone(): string {
  try {
    return safeTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return 'UTC';
  }
}

async function insertAll<T extends ObjectLiteral>(m: EntityManager, entity: EntityTarget<T>, rows: Partial<T>[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 100) {
    // Plain inserts (no listeners): every id/timestamp is set by the builder.
    await m.insert(entity, rows.slice(i, i + 100) as never);
  }
}

@Injectable()
export class SeedService {
  private readonly logger = new Logger('Seed');

  constructor(private readonly db: DbService) {}

  /**
   * Creates the demo user, or wipes the existing demo user's data (keeping its id, so issued tokens
   * and the RAG tenant stay valid; tombstones tell the index what disappeared) and re-seeds it.
   */
  async seedDemo(now: Date = new Date()): Promise<User> {
    const passwordHash = await bcrypt.hash(randomBytes(24).toString('base64url'), 10);
    const user = await this.db.write(async (m) => {
      let user = await m.findOne(User, { where: { email: DEMO_EMAIL } });
      if (user) {
        await this.wipe(m, user.id);
        user.name = DEMO_NAME;
        user.passwordHash = passwordHash;
        user.hourlyRate = 95;
        user.currency = 'USD';
        user.timezone = defaultDemoTimezone();
        Object.assign(user, DEMO_BILLING);
        user.updatedAt = now.toISOString();
        user = await m.save(user);
      } else {
        user = await m.save(
          m.create(User, { name: DEMO_NAME, email: DEMO_EMAIL, passwordHash, hourlyRate: 95, currency: 'USD', timezone: defaultDemoTimezone(), ...DEMO_BILLING }),
        );
      }
      const data = buildDemoData(user.id, user.timezone, now);
      await insertAll(m, Prospect, data.prospects);
      await insertAll(m, Activity, data.activities);
      await insertAll(m, FollowUp, data.followUps);
      await insertAll(m, Project, data.projects);
      await insertAll(m, Task, data.tasks);
      await insertAll(m, Task, data.subtasks);
      // Invoices first: billed time entries reference them.
      await insertAll(m, Invoice, data.invoices);
      await insertAll(m, InvoiceItem, data.invoiceItems);
      await insertAll(m, TimeEntry, data.timeEntries);
      await insertAll(m, KnowledgeDoc, data.docs);
      await insertAll(m, AgentMemory, data.memories);
      await insertAll(m, SavedView, data.views);
      return user;
    });
    this.logger.log(`Demo account ready (${DEMO_EMAIL})`);
    return user;
  }

  /** Deletes all of a user's data (not the user), recording RAG tombstones for indexed rows. */
  private async wipe(m: EntityManager, userId: string): Promise<void> {
    const pick = async (entity: EntityTarget<{ id: string; userId: string }>) =>
      (await m.find(entity, { select: { id: true }, where: { userId } })).map((r) => r.id);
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
    await addTombstones(m, userId, 'doc', docs);
    await addTombstones(m, userId, 'prospect', prospects);
    await addTombstones(m, userId, 'activity', activities);
    await addTombstones(m, userId, 'task', tasks);
    await addTombstones(m, userId, 'project', projects);
  }
}
