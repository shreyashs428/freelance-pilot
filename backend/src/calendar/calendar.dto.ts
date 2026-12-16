import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsUUID } from 'class-validator';
import { IsDateOnly } from '../common/validation/validators';

export const CALENDAR_ITEM_TYPES = ['task', 'follow_up', 'invoice', 'project'] as const;
export type CalendarItemType = (typeof CALENDAR_ITEM_TYPES)[number];

/** Longest range one request may cover (a 6-week month grid is 42 days). */
export const MAX_CALENDAR_DAYS = 92;

export class CalendarQueryDto {
  @ApiProperty({ example: '2026-11-30' }) @IsDateOnly() from: string;
  @ApiProperty({ example: '2027-01-10' }) @IsDateOnly() to: string;

  @ApiPropertyOptional({ description: 'Comma-separated subset of task,follow_up,invoice,project (default all).' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.split(',').map((v) => v.trim()).filter(Boolean) : value))
  @IsArray()
  @ArrayMaxSize(4)
  @IsIn(CALENDAR_ITEM_TYPES, { each: true })
  types?: CalendarItemType[];
}

export class RescheduleDto {
  @ApiProperty({ enum: CALENDAR_ITEM_TYPES }) @IsIn(CALENDAR_ITEM_TYPES) type: CalendarItemType;
  @ApiProperty() @IsUUID() id: string;
  @ApiProperty({ example: '2026-12-18', description: 'New local date; follow-ups keep their time of day.' }) @IsDateOnly() date: string;
}
