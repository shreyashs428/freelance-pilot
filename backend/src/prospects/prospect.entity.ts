import { Column, Entity, Index } from 'typeorm';
import { OwnedTimestampedRow } from '../common/database/base.entity';
import type { ProspectSource, ProspectStage } from '../common/enums';

@Entity('prospects')
@Index(['userId', 'expectedCloseDate'])
@Index(['userId', 'stage', 'position'])
export class Prospect extends OwnedTimestampedRow {
  @Column({ type: 'varchar', length: 200 })
  name: string;

  @Column({ type: 'varchar', length: 200, nullable: true })
  company: string | null;

  @Column({ type: 'varchar', length: 254, nullable: true })
  email: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  phone: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  website: string | null;

  @Column({ type: 'varchar', length: 20, default: 'other' })
  source: ProspectSource;

  @Column({ type: 'varchar', length: 20, default: 'lead' })
  stage: ProspectStage;

  @Column({ type: 'real', default: 0 })
  value: number;

  @Column({ type: 'integer', default: 10 })
  probability: number;

  @Column({ type: 'simple-json' })
  tags: string[];

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ type: 'varchar', length: 30, nullable: true })
  lastContactedAt: string | null;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  lostReason: string | null;

  @Column({ type: 'real', default: 0 })
  position: number;

  /** When the prospect last entered `won` (cleared when it leaves). Drives the revenue chart. */
  @Column({ type: 'varchar', length: 30, nullable: true })
  wonAt: string | null;

  /** Round 4: when the deal is expected to close (`YYYY-MM-DD`), drives the revenue forecast. */
  @Column({ type: 'varchar', length: 10, nullable: true })
  expectedCloseDate: string | null;

  /** Round 4: when the prospect entered its current stage (null on rows from before: falls back to createdAt). */
  @Column({ type: 'varchar', length: 30, nullable: true })
  stageChangedAt: string | null;
}
