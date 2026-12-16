import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { OwnedRow, OwnedTimestampedRow } from '../common/database/base.entity';
import type { InvoiceStatus } from '../common/enums';
import { Project } from '../projects/project.entity';
import { Prospect } from '../prospects/prospect.entity';

@Entity('invoices')
@Index(['userId', 'number'], { unique: true })
@Index(['userId', 'status', 'dueDate'])
export class Invoice extends OwnedTimestampedRow {
  /** Human number, e.g. `INV-2026-0007` (sequential per user and issue year). */
  @Column({ type: 'varchar', length: 40 })
  number: string;

  @Column({ type: 'varchar', length: 10, default: 'draft' })
  status: InvoiceStatus;

  @Index()
  @Column({ type: 'varchar', length: 36, nullable: true })
  prospectId: string | null;

  @ManyToOne(() => Prospect, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'prospectId' })
  prospect?: Prospect | null;

  @Index()
  @Column({ type: 'varchar', length: 36, nullable: true })
  projectId: string | null;

  @ManyToOne(() => Project, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'projectId' })
  project?: Project | null;

  // Client details are a snapshot: the invoice must not change when the CRM record does.
  @Column({ type: 'varchar', length: 200 })
  clientName: string;

  @Column({ type: 'varchar', length: 200, nullable: true })
  clientCompany: string | null;

  @Column({ type: 'varchar', length: 254, nullable: true })
  clientEmail: string | null;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  clientAddress: string | null;

  @Column({ type: 'varchar', length: 10 })
  issueDate: string;

  @Column({ type: 'varchar', length: 10 })
  dueDate: string;

  @Column({ type: 'varchar', length: 3, default: 'USD' })
  currency: string;

  @Column({ type: 'real', default: 0 })
  taxRate: number;

  @Column({ type: 'real', default: 0 })
  discount: number;

  // Stored totals (recomputed on every change) so lists and summaries need no item scan.
  @Column({ type: 'real', default: 0 })
  subtotal: number;

  @Column({ type: 'real', default: 0 })
  taxAmount: number;

  @Column({ type: 'real', default: 0 })
  total: number;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ type: 'varchar', length: 30, nullable: true })
  sentAt: string | null;

  @Column({ type: 'varchar', length: 30, nullable: true })
  paidAt: string | null;
}

export type InvoiceItemSource = 'time' | 'manual';

@Entity('invoice_items')
@Index(['invoiceId', 'position'])
export class InvoiceItem extends OwnedRow {
  @Column({ type: 'varchar', length: 36 })
  invoiceId: string;

  @ManyToOne(() => Invoice, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'invoiceId' })
  invoice?: Invoice;

  @Column({ type: 'integer', default: 0 })
  position: number;

  @Column({ type: 'varchar', length: 500 })
  description: string;

  @Column({ type: 'real' })
  quantity: number;

  @Column({ type: 'real' })
  unitPrice: number;

  @Column({ type: 'real' })
  amount: number;

  @Column({ type: 'varchar', length: 10, default: 'manual' })
  source: InvoiceItemSource;

  /** Billed minutes for `time` items (null for manual ones). */
  @Column({ type: 'integer', nullable: true })
  minutes: number | null;
}
