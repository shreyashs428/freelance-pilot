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
}
