import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Records corpus ids (`${sourceType}:${entityId}`) removed so `/knowledge/corpus?since=` can report them. */
@Entity('rag_tombstones')
@Index(['userId', 'deletedAt'])
export class RagTombstone {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 36 })
  userId: string;

  @Column({ type: 'varchar', length: 60 })
  corpusId: string;

  @Column({ type: 'varchar', length: 30 })
  deletedAt: string;
}
