import { Column, Entity, Index } from 'typeorm';
import { OwnedRow } from '../common/database/base.entity';

/**
 * A notification the user has read. Notifications themselves are computed from live data; their
 * keys embed the date that triggered them (e.g. `task_overdue:<id>:2026-12-14`), so a rescheduled
 * item that falls due again shows up as a new, unread notification.
 */
@Entity('notification_reads')
@Index(['userId', 'key'], { unique: true })
export class NotificationRead extends OwnedRow {
  @Column({ type: 'varchar', length: 200 })
  key: string;

  @Column({ type: 'varchar', length: 30 })
  readAt: string;
}
