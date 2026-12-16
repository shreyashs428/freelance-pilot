import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { OwnedRow } from '../common/database/base.entity';
import { Invoice } from '../invoices/invoice.entity';
import { Project } from '../projects/project.entity';
import { Task } from '../tasks/task.entity';

@Entity('time_entries')
@Index(['userId', 'billable', 'invoiceId'])
@Index(['userId', 'startedAt'])
export class TimeEntry extends OwnedRow {
  @Column({ type: 'varchar', length: 500, nullable: true })
  description: string | null;

  @Index()
  @Column({ type: 'varchar', length: 36, nullable: true })
  taskId: string | null;

  @ManyToOne(() => Task, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'taskId' })
  task?: Task | null;

  @Index()
  @Column({ type: 'varchar', length: 36, nullable: true })
  projectId: string | null;

  @ManyToOne(() => Project, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'projectId' })
  project?: Project | null;

  @Column({ type: 'varchar', length: 30 })
  startedAt: string;

  /** null = running timer. */
  @Column({ type: 'varchar', length: 30, nullable: true })
  endedAt: string | null;

  /** Stored for finished entries; computed live for a running one. */
  @Column({ type: 'integer', default: 0 })
  minutes: number;

  @Column({ type: 'boolean', default: true })
  billable: boolean;

  /** Set once the entry is billed: it is then locked until the invoice is deleted or the line removed. */
  @Index()
  @Column({ type: 'varchar', length: 36, nullable: true })
  invoiceId: string | null;

  @ManyToOne(() => Invoice, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'invoiceId' })
  invoice?: Invoice | null;

  /** The invoice line this entry was rolled into. */
  @Column({ type: 'varchar', length: 36, nullable: true })
  invoiceItemId: string | null;
}
