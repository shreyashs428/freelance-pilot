import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { OwnedRow } from '../common/database/base.entity';
import { Conversation } from './conversation.entity';
import type { RunStats } from './run-stats';

@Entity('chat_messages')
@Index(['conversationId', 'createdAt'])
export class ChatMessage extends OwnedRow {
  @Column({ type: 'varchar', length: 36 })
  conversationId: string;

  @ManyToOne(() => Conversation, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'conversationId' })
  conversation?: Conversation;

  @Column({ type: 'varchar', length: 10 })
  role: 'user' | 'assistant';

  @Column({ type: 'text' })
  content: string;

  @Column({ type: 'simple-json' })
  events: Record<string, unknown>[];

  /** Agent run metrics from the AI service's `run` event (assistant messages only). */
  @Column({ type: 'simple-json', nullable: true })
  run: RunStats | null;

  /** The user's rating of an assistant answer. */
  @Column({ type: 'varchar', length: 4, nullable: true })
  feedback: 'up' | 'down' | null;

  /** Monotonic order within a conversation (createdAt can tie within a millisecond). */
  @Column({ type: 'integer', default: 0 })
  seq: number;
}
