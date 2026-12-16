import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentMemory } from './agent-memory.entity';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { ChatMessage } from './chat-message.entity';
import { ChatService } from './chat.service';
import { Conversation } from './conversation.entity';
import { MemoryController } from './memory.controller';
import { MemoryService } from './memory.service';

@Module({
  imports: [TypeOrmModule.forFeature([Conversation, ChatMessage, AgentMemory])],
  controllers: [AiController, MemoryController],
  providers: [AiService, ChatService, MemoryService],
})
export class AiModule {}
