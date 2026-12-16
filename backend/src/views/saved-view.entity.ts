import { Column, Entity, Index } from 'typeorm';
import { OwnedTimestampedRow } from '../common/database/base.entity';
import type { ViewScope } from './views.dto';

/** A named set of list filters the user can return to in one click ("Acme this week", "Urgent"). */
@Entity('saved_views')
@Index(['userId', 'scope', 'position'])
export class SavedView extends OwnedTimestampedRow {
  @Column({ type: 'varchar', length: 20 })
  scope: ViewScope;

  @Column({ type: 'varchar', length: 60 })
  name: string;

  @Column({ type: 'simple-json' })
  filters: Record<string, string>;

  @Column({ type: 'real', default: 0 })
  position: number;
}
