import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AccessToken, CurrentUser } from '../common/decorators/current-user.decorator';
import { AiRateLimitGuard } from '../common/rate-limit/ai-rate-limit.guard';
import type { User } from '../users/user.entity';
import { BreakdownDto, ChatDto, DraftEmailDto, ProposalDto, FeedbackDto, RagSearchDto, RenameConversationDto, UsageQueryDto } from './ai.dto';
import { AiService } from './ai.service';
import { ChatService } from './chat.service';

@ApiTags('ai')
@ApiBearerAuth()
@Controller('ai')
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly chat: ChatService,
  ) {}

  /** `?refresh=true` skips the cached answer (Settings' "Check again" right after adding a key or restarting the AI service). */
  @Get('status')
  status(@Query('refresh') refresh?: string) {
    return this.ai.status(refresh === 'true');
  }

  // ---- conversations
  @Get('conversations')
  conversations(@CurrentUser() user: User) {
    return this.chat.list(user);
  }

  @Get('conversations/:id')
  conversation(@CurrentUser() user: User, @Param('id') id: string) {
    return this.chat.get(user, id);
  }

  @Patch('conversations/:id')
  renameConversation(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: RenameConversationDto) {
    return this.chat.rename(user, id, dto);
  }

  @Patch('messages/:id/feedback')
  feedback(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: FeedbackDto) {
    return this.chat.feedback(user, id, dto);
  }

  /** Copilot observability: runs, tokens, latency, tool usage and feedback over the last N days. */
  @Get('usage')
  usage(@CurrentUser() user: User, @Query() q: UsageQueryDto) {
    return this.chat.usage(user, q);
  }

  @Delete('conversations/:id')
  deleteConversation(@CurrentUser() user: User, @Param('id') id: string) {
    return this.chat.remove(user, id);
  }

  /** Server-Sent Events: `conversation` first, then the agent's events passed through unchanged. */
  @Post('chat')
  @UseGuards(AiRateLimitGuard)
  @ApiProduces('text/event-stream')
  async stream(@CurrentUser() user: User, @AccessToken() token: string, @Body() dto: ChatDto, @Res() res: Response) {
    await this.chat.stream(user, token, dto, res);
  }

  // ---- JSON features
  @Post('insights/prospect/:id')
  @UseGuards(AiRateLimitGuard)
  @HttpCode(200)
  insights(@CurrentUser() user: User, @AccessToken() token: string, @Param('id') id: string) {
    return this.ai.insights(user, token, id);
  }

  @Post('briefing')
  @UseGuards(AiRateLimitGuard)
  @HttpCode(200)
  briefing(@CurrentUser() user: User, @AccessToken() token: string) {
    return this.ai.briefing(user, token);
  }

  @Post('tasks/:id/breakdown')
  @UseGuards(AiRateLimitGuard)
  @HttpCode(200)
  breakdown(@CurrentUser() user: User, @AccessToken() token: string, @Param('id') id: string, @Body() dto: BreakdownDto) {
    return this.ai.breakdown(user, token, id, dto);
  }

  @Post('draft-email')
  @UseGuards(AiRateLimitGuard)
  @HttpCode(200)
  draftEmail(@CurrentUser() user: User, @AccessToken() token: string, @Body() dto: DraftEmailDto) {
    return this.ai.draftEmail(user, token, dto);
  }

  @Post('proposals')
  @UseGuards(AiRateLimitGuard)
  @HttpCode(200)
  proposal(@CurrentUser() user: User, @AccessToken() token: string, @Body() dto: ProposalDto) {
    return this.ai.proposal(user, token, dto);
  }

  // ---- RAG (works without an LLM provider)
  @Get('rag/stats')
  ragStats(@AccessToken() token: string) {
    return this.ai.ragStats(token);
  }

  /** Counts against the AI budget: with a provider configured, search expands and reranks with the model. */
  @Post('rag/search')
  @UseGuards(AiRateLimitGuard)
  @HttpCode(200)
  ragSearch(@CurrentUser() user: User, @AccessToken() token: string, @Body() dto: RagSearchDto) {
    return this.ai.ragSearch(user, token, dto);
  }

  /** Counts against the AI budget: a full reindex re-embeds every chunk (a paid API with Gemini/Voyage). */
  @Post('rag/reindex')
  @UseGuards(AiRateLimitGuard)
  @HttpCode(200)
  ragReindex(@AccessToken() token: string) {
    return this.ai.ragReindex(token);
  }
}
