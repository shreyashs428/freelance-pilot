import { Column, Entity, Index } from 'typeorm';
import { BaseRow } from '../common/database/base.entity';

@Entity('users')
export class User extends BaseRow {
  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 254 })
  email: string;

  @Column({ type: 'varchar', length: 100 })
  passwordHash: string;

  @Column({ type: 'real', default: 50 })
  hourlyRate: number;

  @Column({ type: 'varchar', length: 3, default: 'USD' })
  currency: string;

  @Column({ type: 'varchar', length: 64, default: 'UTC' })
  timezone: string;

  @Column({ type: 'varchar', length: 30, nullable: true })
  updatedAt: string | null;

  // ---- Billing profile (printed on invoices, used as invoice defaults)
  @Column({ type: 'varchar', length: 200, nullable: true })
  businessName: string | null;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  businessAddress: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  taxId: string | null;

  @Column({ type: 'varchar', length: 2000, nullable: true })
  paymentInstructions: string | null;

  /** Percent applied to new invoices (0–100). */
  @Column({ type: 'real', default: 0 })
  defaultTaxRate: number;

  /** Days between issue and due date on new invoices. */
  @Column({ type: 'integer', default: 14 })
  paymentTermsDays: number;

  // ---- Round 5
  /** Bumped on password change / "sign out everywhere": tokens carrying an older `sv` claim are rejected. */
  @Column({ type: 'integer', default: 0 })
  sessionVersion: number;

  /** Monthly income target in the user's currency (null = no goal). */
  @Column({ type: 'real', nullable: true })
  monthlyIncomeGoal: number | null;

  /** Set when the user hides the getting-started checklist. */
  @Column({ type: 'varchar', length: 30, nullable: true })
  onboardingDismissedAt: string | null;

  /**
   * When every RAG corpus item changed without its row's `updatedAt` moving: the demo reset (all records
   * replaced by rows dated in the past) or a currency change (amounts in the text). The corpus then sends
   * every item to a sync whose watermark is older; otherwise the demo's index was left empty (only the
   * old rows' tombstones arrived) and amounts kept the old currency.
   */
  @Column({ type: 'varchar', length: 30, nullable: true })
  corpusResetAt: string | null;
}
