import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { OwnedTimestampedRow } from '../common/database/base.entity';
import type { KnowledgeKind } from '../common/enums';
import { Project } from '../projects/project.entity';
import { Prospect } from '../prospects/prospect.entity';

@Index(['userId', 'updatedAt'])
@Entity('knowledge_docs')
export class KnowledgeDoc extends OwnedTimestampedRow {
  @Column({ type: 'varchar', length: 200 })
  title: string;

  @Column({ type: 'varchar', length: 20, default: 'note' })
  kind: KnowledgeKind;

  @Column({ type: 'text' })
  content: string;

  @Column({ type: 'simple-json' })
  tags: string[];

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

  @Column({ type: 'integer', default: 0 })
  wordCount: number;
}
