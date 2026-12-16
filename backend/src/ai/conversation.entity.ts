import { Column, Entity, Index } from 'typeorm';
import { OwnedTimestampedRow } from '../common/database/base.entity';

export interface PendingAction {
  id: string;
  name: string;
  input: Record<string, unknown>;
  summary: string;
}

@Entity('conversations')
@Index(['userId', 'updatedAt'])
export class Conversation extends OwnedTimestampedRow {
  @Column({ type: 'varchar', length: 200 })
  title: string;

  /** The last `confirm` event awaiting the user's decision (cleared once decided). */
  @Column({ type: 'simple-json', nullable: true })
  pendingAction: PendingAction | null;
}
