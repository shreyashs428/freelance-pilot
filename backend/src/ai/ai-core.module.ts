import { Global, Module } from '@nestjs/common';
import { AiClient } from './ai-client.service';
import { RagSyncService } from './rag-sync.service';

@Global()
@Module({
  providers: [AiClient, RagSyncService],
  exports: [AiClient, RagSyncService],
})
export class AiCoreModule {}
