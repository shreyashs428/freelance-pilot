import { Column, Entity, Index } from 'typeorm';
import { OwnedTimestampedRow } from '../common/database/base.entity';

export const MEMORY_CATEGORIES = ['preference', 'fact', 'client', 'style', 'other'] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];

export const MEMORY_SOURCES = ['user', 'agent'] as const;
export type MemorySource = (typeof MEMORY_SOURCES)[number];

/**
 * Long-term copilot memory: durable facts and preferences about the user ("I invoice on the 1st",
 * "keep emails under 120 words"). Written by the user in Settings or by the agent's `remember`
 * tool; the AI service retrieves the relevant ones into the system prompt of every chat.
 */
@Entity('agent_memories')
@Index(['userId', 'updatedAt'])
export class AgentMemory extends OwnedTimestampedRow {
  @Column({ type: 'varchar', length: 500 })
  content: string;

  @Column({ type: 'varchar', length: 20, default: 'fact' })
  category: MemoryCategory;

  @Column({ type: 'varchar', length: 10, default: 'user' })
  source: MemorySource;

  /** Pinned memories are always included in the agent's context. */
  @Column({ type: 'boolean', default: false })
  pinned: boolean;

  /** Lower-cased, whitespace-collapsed content used for duplicate detection. */
  @Column({ type: 'varchar', length: 500 })
  normalized: string;
}
