import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class RenderTemplateDto {
  @ApiPropertyOptional({ description: 'A knowledge document of kind template (or any document).' })
  @IsOptional()
  @IsUUID()
  templateId?: string;

  @ApiPropertyOptional({ description: 'Ad-hoc template text (used when templateId is absent).' })
  @IsOptional()
  @IsString()
  @MaxLength(50_000)
  content?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  prospectId?: string;
}
