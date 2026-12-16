import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { OwnedTimestampedRow } from '../common/database/base.entity';
import type { TaskPriority, TaskStatus } from '../common/enums';
import { Project } from '../projects/project.entity';
import { Prospect } from '../prospects/prospect.entity';
import type { Recurrence } from './recurrence';

@Entity('tasks')
@Index(['userId', 'status', 'position'])
@Index(['userId', 'dueDate'])
export class Task extends OwnedTimestampedRow {
  @Column({ type: 'varchar', length: 300 })
  title: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ type: 'varchar', length: 20, default: 'todo' })
  status: TaskStatus;

  @Column({ type: 'varchar', length: 10, default: 'medium' })
  priority: TaskPriority;

  @Column({ type: 'varchar', length: 10, nullable: true })
  dueDate: string | null;

  @Column({ type: 'integer', nullable: true })
  estimateMinutes: number | null;

  @Index()
  @Column({ type: 'varchar', length: 36, nullable: true })
  projectId: string | null;

  @ManyToOne(() => Project, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'projectId' })
  project?: Project | null;

  @Index()
  @Column({ type: 'varchar', length: 36, nullable: true })
  prospectId: string | null;

  @ManyToOne(() => Prospect, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'prospectId' })
  prospect?: Prospect | null;

  @Index()
  @Column({ type: 'varchar', length: 36, nullable: true })
  parentId: string | null;

  @ManyToOne(() => Task, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'parentId' })
  parent?: Task | null;

  @Column({ type: 'simple-json' })
  tags: string[];

  @Column({ type: 'real', default: 0 })
  position: number;

  @Column({ type: 'varchar', length: 30, nullable: true })
  completedAt: string | null;

  /** Repeat rule (top-level tasks only); completing the task creates the next occurrence. */
  @Column({ type: 'simple-json', nullable: true })
  recurrence: Recurrence | null;

  /** The occurrence created when this one was completed (prevents creating it twice). */
  @Column({ type: 'varchar', length: 36, nullable: true })
  nextOccurrenceId: string | null;
}
