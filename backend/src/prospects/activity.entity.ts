import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { OwnedRow } from '../common/database/base.entity';
import type { ActivityType } from '../common/enums';
import { Prospect } from './prospect.entity';

@Entity('activities')
@Index(['userId', 'occurredAt'])
export class Activity extends OwnedRow {
  @Index()
  @Column({ type: 'varchar', length: 36 })
  prospectId: string;

  @ManyToOne(() => Prospect, { onDelete: 'CASCADE', nullable: false, createForeignKeyConstraints: true })
  @JoinColumn({ name: 'prospectId' })
  prospect?: Prospect;

  @Column({ type: 'varchar', length: 20 })
  type: ActivityType;

  @Column({ type: 'text' })
  content: string;

  @Column({ type: 'varchar', length: 30 })
  occurredAt: string;
}
