import { BadRequestException, ForbiddenException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { EntityManager, EntityTarget, ObjectLiteral } from 'typeorm';
import { AgentMemory } from '../ai/agent-memory.entity';
import { AiClient } from '../ai/ai-client.service';
import { ChatMessage } from '../ai/chat-message.entity';
import { Conversation } from '../ai/conversation.entity';
import { DbService } from '../common/database/db.service';
import { DEMO_EMAIL } from '../database/seed/demo-data';
import { wipeUserData } from '../database/wipe';
import { FollowUp } from '../follow-ups/follow-up.entity';
import { Invoice, InvoiceItem } from '../invoices/invoice.entity';
import { KnowledgeDoc } from '../knowledge/knowledge-doc.entity';
import { Project } from '../projects/project.entity';
import { Activity } from '../prospects/activity.entity';
import { Prospect } from '../prospects/prospect.entity';
import { Task } from '../tasks/task.entity';
import { TimeEntry } from '../time-entries/time-entry.entity';
import { User } from '../users/user.entity';
import { UsersService, type UserView } from '../users/users.service';
import { SavedView } from '../views/saved-view.entity';
import { AuthService, BCRYPT_COST, type AuthResponse } from './auth.service';
import { ChangePasswordDto, DeleteAccountDto } from './auth.dto';

export const EXPORT_FORMAT = 'freelancepilot-export';
export const EXPORT_VERSION = 1;

/** The collections of a full account export, in a stable order. */
const COLLECTIONS: [string, EntityTarget<ObjectLiteral>, Record<string, 'ASC' | 'DESC'>][] = [
  ['prospects', Prospect, { createdAt: 'ASC' }],
  ['activities', Activity, { occurredAt: 'ASC' }],
  ['followUps', FollowUp, { dueAt: 'ASC' }],
  ['projects', Project, { createdAt: 'ASC' }],
  ['tasks', Task, { createdAt: 'ASC' }],
  ['timeEntries', TimeEntry, { startedAt: 'ASC' }],
  ['invoices', Invoice, { createdAt: 'ASC' }],
  ['invoiceItems', InvoiceItem, { createdAt: 'ASC' }],
  ['knowledgeDocs', KnowledgeDoc, { createdAt: 'ASC' }],
  ['conversations', Conversation, { createdAt: 'ASC' }],
  ['chatMessages', ChatMessage, { createdAt: 'ASC' }],
  ['memories', AgentMemory, { createdAt: 'ASC' }],
  ['savedViews', SavedView, { createdAt: 'ASC' }],
];

export interface AccountExport {
  format: typeof EXPORT_FORMAT;
  version: number;
  exportedAt: string;
  user: UserView;
  counts: Record<string, number>;
  data: Record<string, Record<string, unknown>[]>;
}

/** Drops the owner column: every exported row belongs to the caller. */
export function exportRow(row: ObjectLiteral): Record<string, unknown> {
  const { userId: _owner, ...rest } = row as Record<string, unknown>;
  void _owner;
  return rest;
}

@Injectable()
export class AccountService {
  private readonly logger = new Logger('Account');

  constructor(
    private readonly db: DbService,
    private readonly auth: AuthService,
    private readonly ai: AiClient,
  ) {}

  private static guardDemo(user: User, what: string): void {
    if (user.email === DEMO_EMAIL) throw new ForbiddenException(`The demo account resets itself, so its ${what} cannot be changed. Create your own account to try this.`);
  }

  private static async verify(user: User, password: string): Promise<void> {
    if (!(await bcrypt.compare(password, user.passwordHash))) throw new UnauthorizedException({ statusCode: 401, message: 'Your current password is not correct', error: 'WRONG_PASSWORD' });
  }

  /** Sets a new password and signs out every other session (their tokens carry the old session version). */
  async changePassword(user: User, dto: ChangePasswordDto): Promise<AuthResponse> {
    AccountService.guardDemo(user, 'password');
    await AccountService.verify(user, dto.currentPassword);
    if (dto.currentPassword === dto.newPassword) throw new BadRequestException('Choose a password that is different from the current one');
    const hash = await bcrypt.hash(dto.newPassword, BCRYPT_COST);
    const saved = await this.db.write(async (m) => {
      const u = await m.findOneOrFail(User, { where: { id: user.id } });
      u.passwordHash = hash;
      u.sessionVersion = (Number(u.sessionVersion) || 0) + 1;
      u.updatedAt = new Date().toISOString();
      return m.save(u);
    });
    return this.auth.issue(saved);
  }

  /** "Sign out everywhere": invalidates every token, then returns a fresh one for this device. */
  async revokeSessions(user: User): Promise<AuthResponse> {
    // Everyone trying the demo shares one account: one visitor must not sign all the others out.
    if (user.email === DEMO_EMAIL) throw new ForbiddenException('The demo account is shared by everyone trying it, so its sessions cannot be signed out. Create your own account to try this.');
    const saved = await this.db.write(async (m) => {
      const u = await m.findOneOrFail(User, { where: { id: user.id } });
      u.sessionVersion = (Number(u.sessionVersion) || 0) + 1;
      return m.save(u);
    });
    return this.auth.issue(saved);
  }

  /** Everything the account owns, as plain JSON (no password hash, no session data). */
  async export(user: User, now: Date = new Date()): Promise<AccountExport> {
    const m: EntityManager = this.db.manager;
    const data: Record<string, Record<string, unknown>[]> = {};
    const counts: Record<string, number> = {};
    for (const [name, entity, order] of COLLECTIONS) {
      const rows = await m.find(entity, { where: { userId: user.id }, order });
      data[name] = rows.map(exportRow);
      counts[name] = rows.length;
    }
    return { format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: now.toISOString(), user: UsersService.toView(user), counts, data };
  }

  /**
   * Deletes the account and everything in it after re-checking the password. The AI service is asked
   * first (best effort) to drop the user's retrieval index, while the token can still identify them.
   */
  async deleteAccount(user: User, token: string, dto: DeleteAccountDto): Promise<{ ok: true; ragPurged: boolean }> {
    AccountService.guardDemo(user, 'account');
    await AccountService.verify(user, dto.password);
    const ragPurged = await this.ai.purgeRag(token);
    await this.db.write(async (m) => {
      await wipeUserData(m, user.id, { tombstones: false });
      await m.delete(User, { id: user.id });
    });
    this.logger.log(`Account ${user.id.slice(0, 8)} deleted${ragPurged ? '' : ' (retrieval index not purged: AI service unreachable)'}`);
    return { ok: true, ragPurged };
  }
}
