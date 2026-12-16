import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CorpusService } from './corpus.service';
import { KnowledgeController } from './knowledge.controller';
import { KnowledgeDoc } from './knowledge-doc.entity';
import { KnowledgeService } from './knowledge.service';
import { RagTombstone } from './rag-tombstone.entity';

@Module({
  imports: [TypeOrmModule.forFeature([KnowledgeDoc, RagTombstone])],
  controllers: [KnowledgeController],
  providers: [KnowledgeService, CorpusService],
  exports: [KnowledgeService, CorpusService],
})
export class KnowledgeModule {}
