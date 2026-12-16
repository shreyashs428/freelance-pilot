import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { OwnedTimestampedRow } from '../common/database/base.entity';
import type { ProjectStatus } from '../common/enums';
import { Prospect } from '../prospects/prospect.entity';

@Index(['userId', 'status'])
@Entity('projects')
export class Project extends OwnedTimestampedRow {
  @Column({ type: 'varchar', length: 200 })
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ type: 'varchar', length: 20, default: 'active' })
  status: ProjectStatus;

  @Index()
  @Column({ type: 'varchar', length: 36, nullable: true })
  prospectId: string | null;

  @ManyToOne(() => Prospect, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'prospectId' })
  prospect?: Prospect | null;

  @Column({ type: 'real', nullable: true })
  budget: number | null;

  @Column({ type: 'real', nullable: true })
  hourlyRate: number | null;

  @Column({ type: 'varchar', length: 7, default: '#6366f1' })
  color: string;

  @Column({ type: 'varchar', length: 10, nullable: true })
  startDate: string | null;

  @Column({ type: 'varchar', length: 10, nullable: true })
  dueDate: string | null;
}
