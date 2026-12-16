import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import { KNOWLEDGE_KINDS, type KnowledgeKind } from '../common/enums';
import { IsOptionalNotNull, IsTags, IsTimestamp, Trim } from '../common/validation/validators';

export const MAX_DOC_CHARS = 200_000;

export class CreateKnowledgeDto {
  @ApiProperty() @Trim() @IsString() @Length(1, 200) title: string;
  @ApiPropertyOptional({ enum: KNOWLEDGE_KINDS }) @IsOptionalNotNull() @IsIn(KNOWLEDGE_KINDS) kind?: KnowledgeKind;
  @ApiProperty({ maxLength: MAX_DOC_CHARS }) @IsString() @Length(1, MAX_DOC_CHARS) content: string;
  @ApiPropertyOptional({ type: [String] }) @IsTags() tags?: string[];
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() prospectId?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() projectId?: string | null;
}

export class UpdateKnowledgeDto extends PartialType(CreateKnowledgeDto, { skipNullProperties: false }) {}

const emptyToUndefined = Transform(({ value }) => (typeof value === 'string' && !value.trim() ? undefined : value));

/** Multipart form fields that accompany `file`. */
export class UploadKnowledgeDto {
  @ApiPropertyOptional({ enum: KNOWLEDGE_KINDS }) @emptyToUndefined @IsOptional() @IsIn(KNOWLEDGE_KINDS) kind?: KnowledgeKind;
  @ApiPropertyOptional() @emptyToUndefined @IsOptional() @IsUUID() prospectId?: string;
  @ApiPropertyOptional() @emptyToUndefined @IsOptional() @IsUUID() projectId?: string;
  @ApiPropertyOptional({ description: 'Defaults to the file name without extension' }) @emptyToUndefined @IsOptional() @IsString() @Length(1, 200) title?: string;
}

export class KnowledgeQueryDto {
  @IsOptional() @IsString() @MaxLength(200) q?: string;
  @IsOptional() @IsIn(KNOWLEDGE_KINDS) kind?: KnowledgeKind;
  @IsOptional() @IsUUID() prospectId?: string;
  @IsOptional() @IsUUID() projectId?: string;
}

export class CorpusQueryDto {
  @ApiPropertyOptional({ description: 'ISO timestamp (the previous response generatedAt)' })
  @IsOptional()
  // Round 10: IsISO8601 let week/ordinal dates through ("2026-W51-3"), which `new Date()` cannot read: 500.
  @IsTimestamp()
  since?: string;
}
