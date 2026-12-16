import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNumber, IsObject, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { IsOptionalNotNull, Trim } from '../common/validation/validators';

export const VIEW_SCOPES = ['tasks', 'prospects'] as const;
export type ViewScope = (typeof VIEW_SCOPES)[number];

/** Filter keys each list understands (the frontend's URL query parameters). */
export const VIEW_FILTER_KEYS: Record<ViewScope, readonly string[]> = {
  tasks: ['q', 'priority', 'projectId', 'prospectId', 'due', 'tag', 'recurring', 'view', 'done'],
  prospects: ['q', 'source', 'view', 'stale'],
};

export const MAX_VIEWS_PER_SCOPE = 30;

export class ViewQueryDto {
  @IsOptional() @IsIn(VIEW_SCOPES) scope?: ViewScope;
}

export class CreateViewDto {
  @ApiProperty({ enum: VIEW_SCOPES }) @IsIn(VIEW_SCOPES) scope: ViewScope;
  @ApiProperty({ maxLength: 60 }) @Trim() @IsString() @Length(1, 60) name: string;
  @ApiProperty({ type: Object, example: { priority: 'urgent', due: 'week' } }) @IsObject() filters: Record<string, unknown>;
}

export class UpdateViewDto {
  @ApiPropertyOptional() @IsOptionalNotNull() @Trim() @IsString() @Length(1, 60) name?: string;
  @ApiPropertyOptional({ type: Object }) @IsOptionalNotNull() @IsObject() filters?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptionalNotNull() @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(-1e6) @Max(1e6) position?: number;
}
