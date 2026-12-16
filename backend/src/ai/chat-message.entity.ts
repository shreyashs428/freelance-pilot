import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { OwnedRow } from '../common/database/base.entity';
import { Conversation } from './conversation.entity';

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

  /** Monotonic order within a conversation (createdAt can tie within a millisecond). */
  @Column({ type: 'integer', default: 0 })
  seq: number;
}
