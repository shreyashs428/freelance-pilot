import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsObject, IsOptional, IsString, Length, MaxLength } from 'class-validator';

export const DUPLICATE_MODES = ['skip', 'update', 'create'] as const;
export type DuplicateMode = (typeof DUPLICATE_MODES)[number];

/** CSV text is sent as JSON (the import routes accept bodies up to 4 MB; see app.setup.ts). */
export const MAX_CSV_CHARS = 950_000;
export const MAX_IMPORT_ROWS = 2000;

export class ImportPreviewDto {
  @ApiProperty({ description: `CSV text (header row first; , ; or tab separated; max ${MAX_CSV_CHARS} chars)` })
  @IsString()
  @Length(1, MAX_CSV_CHARS)
  csv: string;

  @ApiPropertyOptional({ description: 'Field key → header label. Omit to use the suggested mapping.' })
  @IsOptional()
  @IsObject()
  mapping?: Record<string, string>;
}

export class ImportCommitDto extends ImportPreviewDto {
  @ApiPropertyOptional({ enum: DUPLICATE_MODES, default: 'skip', description: 'What to do with rows that match an existing record.' })
  @IsOptional()
  @IsIn(DUPLICATE_MODES)
  duplicates?: DuplicateMode;
}

export class ExportQueryDto {
  @IsOptional() @IsString() @MaxLength(200) q?: string;
}
