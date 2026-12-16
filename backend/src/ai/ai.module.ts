import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { ChatMessage } from './chat-message.entity';
import { ChatService } from './chat.service';
import { Conversation } from './conversation.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Conversation, ChatMessage])],
  controllers: [AiController],
  providers: [AiService, ChatService],
})
export class AiModule {}
