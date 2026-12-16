import { Injectable } from '@nestjs/common';
import { AiClient } from '../ai/ai-client.service';
import { Conversation } from '../ai/conversation.entity';
import { DbService } from '../common/database/db.service';
import { Invoice } from '../invoices/invoice.entity';
import { KnowledgeDoc } from '../knowledge/knowledge-doc.entity';
import { Project } from '../projects/project.entity';
import { Prospect } from '../prospects/prospect.entity';
import { Task } from '../tasks/task.entity';
import { TimeEntry } from '../time-entries/time-entry.entity';
import { User } from '../users/user.entity';
import { buildOnboarding, type OnboardingView } from './onboarding';

@Injectable()
export class OnboardingService {
  constructor(
    private readonly db: DbService,
    private readonly ai: AiClient,
  ) {}

  async get(user: User): Promise<OnboardingView> {
    const m = this.db.manager;
    const where = { userId: user.id };
    const [prospects, projects, tasks, timeEntries, invoices, knowledgeDocs, conversations, ai] = await Promise.all([
      m.count(Prospect, { where }),
      m.count(Project, { where }),
      m.count(Task, { where }),
      m.count(TimeEntry, { where }),
      m.count(Invoice, { where }),
      m.count(KnowledgeDoc, { where }),
      m.count(Conversation, { where }),
      this.ai.status(),
    ]);
    return buildOnboarding(user, { prospects, projects, tasks, timeEntries, invoices, knowledgeDocs, conversations }, ai.enabled);
  }

  async setDismissed(user: User, dismissed: boolean): Promise<OnboardingView> {
    const saved = await this.db.write(async (m) => {
      const u = await m.findOneOrFail(User, { where: { id: user.id } });
      u.onboardingDismissedAt = dismissed ? new Date().toISOString() : null;
      return m.save(u);
    });
    return this.get(saved);
  }
}
