import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { OwnedRow } from '../common/database/base.entity';
import type { FollowUpChannel } from '../common/enums';
import { Prospect } from '../prospects/prospect.entity';

@Entity('follow_ups')
@Index(['userId', 'done', 'dueAt'])
export class FollowUp extends OwnedRow {
  @Index()
  @Column({ type: 'varchar', length: 36 })
  prospectId: string;

  @ManyToOne(() => Prospect, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'prospectId' })
  prospect?: Prospect;

  @Column({ type: 'varchar', length: 300 })
  title: string;

  @Column({ type: 'varchar', length: 20, default: 'email' })
  channel: FollowUpChannel;

  @Column({ type: 'varchar', length: 30 })
  dueAt: string;

  @Column({ type: 'boolean', default: false })
  done: boolean;

  @Column({ type: 'varchar', length: 30, nullable: true })
  completedAt: string | null;
}
