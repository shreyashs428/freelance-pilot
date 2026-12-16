import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { CORPUS_SOURCE_TYPES, EMAIL_PURPOSES, type CorpusSourceType, type EmailPurpose } from '../common/enums';
import { IsOptionalNotNull, Trim } from '../common/validation/validators';

export class ChatActionDto {
  @ApiProperty() @IsString() @Length(1, 200) id: string;
  @ApiProperty() @IsBoolean() approved: boolean;
}

export class ChatContextDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) page?: string;
  @ApiPropertyOptional({ enum: ['task', 'prospect', 'project'] }) @IsOptional() @IsIn(['task', 'prospect', 'project']) entityType?: 'task' | 'prospect' | 'project';
  @ApiPropertyOptional() @IsOptional() @IsUUID() entityId?: string;
}

export class ChatDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() conversationId?: string;
  /** Trimmed first: a message of only spaces/newlines is refused (it used to be stored as an empty turn). */
  @ApiPropertyOptional({ maxLength: 8000 })
  @IsOptionalNotNull()
  @Trim()
  @IsString()
  @Length(1, 8000, { message: 'message must be 1 to 8000 characters long (not counting surrounding spaces)' })
  message?: string;
  @ApiPropertyOptional({ type: ChatActionDto }) @IsOptionalNotNull() @ValidateNested() @Type(() => ChatActionDto) action?: ChatActionDto;
  /**
   * Round 10: regenerate/retry. The id of the assistant answer (from the `conversation` frame) this message replaces:
   * when the conversation still ends with that same user message (and at most that answer), the stored message is
   * reused and the answer replaced, instead of storing the user message a second time.
   */
  @ApiPropertyOptional() @IsOptional() @IsUUID() retryOf?: string;
  @ApiPropertyOptional({ type: ChatContextDto }) @IsOptional() @ValidateNested() @Type(() => ChatContextDto) context?: ChatContextDto;
}

export class BreakdownDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() create?: boolean;
}

export class DraftEmailDto {
  @ApiProperty() @IsUUID() prospectId: string;
  @ApiProperty({ enum: EMAIL_PURPOSES }) @IsIn(EMAIL_PURPOSES) purpose: EmailPurpose;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) notes?: string;
}

export class ProposalDto {
  @ApiProperty() @IsUUID() prospectId: string;
  @ApiPropertyOptional({ description: 'What the proposal should cover or emphasise.' }) @IsOptional() @IsString() @MaxLength(4000) brief?: string;
}

export class RagSearchDto {
  @ApiProperty() @IsString() @Length(1, 1000) query: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 20 }) @IsOptional() @IsInt() @Min(1) @Max(20) k?: number;
  @ApiPropertyOptional({ enum: CORPUS_SOURCE_TYPES, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsIn(CORPUS_SOURCE_TYPES, { each: true })
  sourceTypes?: CorpusSourceType[];
  @ApiPropertyOptional() @IsOptional() @IsUUID() prospectId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() projectId?: string;
  @ApiPropertyOptional({ enum: ['auto', 'llm', 'heuristic', 'off'] }) @IsOptional() @IsIn(['auto', 'llm', 'heuristic', 'off']) rerank?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() expand?: boolean;
}

export class RenameConversationDto {
  @ApiProperty({ maxLength: 200 }) @Trim() @IsString() @Length(1, 200) title: string;
}

export class FeedbackDto {
  @ApiPropertyOptional({ enum: ['up', 'down'], nullable: true, description: 'null clears the rating' })
  @IsOptional()
  @IsIn(['up', 'down'])
  feedback?: 'up' | 'down' | null;
}

export class UsageQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 90, default: 30 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(90) days?: number;
}
