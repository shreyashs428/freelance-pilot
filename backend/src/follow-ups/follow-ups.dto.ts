import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsISO8601, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { FOLLOW_UP_CHANNELS, type FollowUpChannel } from '../common/enums';
import { IsOptionalNotNull, Trim } from '../common/validation/validators';

export const FOLLOW_UP_FILTERS = ['pending', 'done', 'overdue', 'today', 'all'] as const;
export type FollowUpFilter = (typeof FOLLOW_UP_FILTERS)[number];

export class CreateFollowUpDto {
  @ApiProperty() @IsUUID() prospectId: string;
  @ApiProperty() @Trim() @IsString() @Length(1, 300) title: string;
  @ApiPropertyOptional({ enum: FOLLOW_UP_CHANNELS }) @IsOptionalNotNull() @IsIn(FOLLOW_UP_CHANNELS) channel?: FollowUpChannel;
  @ApiProperty({ example: '2026-12-18T09:00:00.000Z' })
  @IsISO8601({ strict: true }, { message: 'dueAt must be an ISO-8601 timestamp' })
  dueAt: string;
}

export class UpdateFollowUpDto {
  @ApiPropertyOptional() @IsOptionalNotNull() @Trim() @IsString() @Length(1, 300) title?: string;
  @ApiPropertyOptional({ enum: FOLLOW_UP_CHANNELS }) @IsOptionalNotNull() @IsIn(FOLLOW_UP_CHANNELS) channel?: FollowUpChannel;
  @ApiPropertyOptional() @IsOptionalNotNull() @IsISO8601({ strict: true }, { message: 'dueAt must be an ISO-8601 timestamp' }) dueAt?: string;
  @ApiPropertyOptional() @IsOptionalNotNull() @IsBoolean() done?: boolean;
}

export class FollowUpQueryDto {
  @IsOptional() @IsIn(FOLLOW_UP_FILTERS) status?: FollowUpFilter;
  @IsOptional() @IsUUID() prospectId?: string;
}
