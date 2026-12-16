import { randomUUID } from 'crypto';
import { BeforeInsert, Column, Index, PrimaryColumn } from 'typeorm';

/** id (UUID) + createdAt (ISO string) assigned on insert. */
export abstract class BaseRow {
  @PrimaryColumn({ type: 'varchar', length: 36 })
  id: string;

  @Column({ type: 'varchar', length: 30 })
  createdAt: string;

  @BeforeInsert()
  protected assignBaseFields(): void {
    if (!this.id) this.id = randomUUID();
    if (!this.createdAt) this.createdAt = new Date().toISOString();
  }
}

/** A row owned by one user. Every query MUST filter on `userId`. */
export abstract class OwnedRow extends BaseRow {
  @Index()
  @Column({ type: 'varchar', length: 36 })
  userId: string;
}

/** Owned row with an `updatedAt` ISO timestamp (set on insert; services bump it on change). */
export abstract class OwnedTimestampedRow extends OwnedRow {
  @Column({ type: 'varchar', length: 30 })
  updatedAt: string;

  @BeforeInsert()
  protected assignUpdatedAt(): void {
    if (!this.updatedAt) this.updatedAt = this.createdAt ?? new Date().toISOString();
  }
}
