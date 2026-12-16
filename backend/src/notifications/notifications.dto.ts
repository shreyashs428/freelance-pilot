import { ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class MarkNotificationsDto {
  @ApiPropertyOptional({ type: [String], description: 'Notification ids (keys) to mark.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  ids?: string[];

  @ApiPropertyOptional({ description: 'Mark every current notification read.' })
  @IsOptional()
  @IsBoolean()
  all?: boolean;
}
