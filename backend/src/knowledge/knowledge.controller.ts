import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RagSync } from '../common/decorators/rag-sync.decorator';
import type { User } from '../users/user.entity';
import { CorpusService } from './corpus.service';
import { CorpusQueryDto, CreateKnowledgeDto, KnowledgeQueryDto, UpdateKnowledgeDto, UploadKnowledgeDto } from './knowledge.dto';
import { KnowledgeService, MAX_UPLOAD_BYTES, type UploadedFileLike } from './knowledge.service';

@ApiTags('knowledge')
@ApiBearerAuth()
@RagSync()
@Controller('knowledge')
export class KnowledgeController {
  constructor(
    private readonly knowledge: KnowledgeService,
    private readonly corpus: CorpusService,
  ) {}

  @Get()
  list(@CurrentUser() user: User, @Query() query: KnowledgeQueryDto) {
    return this.knowledge.list(user, query);
  }

  /** Everything the RAG index should hold for this user (incremental with `since`). */
  @Get('corpus')
  getCorpus(@CurrentUser() user: User, @Query() query: CorpusQueryDto) {
    return this.corpus.build(user, query.since);
  }

  @Post()
  create(@CurrentUser() user: User, @Body() dto: CreateKnowledgeDto) {
    return this.knowledge.create(user, dto);
  }

  @Post('upload')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
        kind: { type: 'string' },
        prospectId: { type: 'string' },
        projectId: { type: 'string' },
        title: { type: 'string' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 10 } }))
  upload(@CurrentUser() user: User, @UploadedFile() file: UploadedFileLike | undefined, @Body() dto: UploadKnowledgeDto) {
    return this.knowledge.upload(user, file, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: User, @Param('id') id: string) {
    return this.knowledge.get(user, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: UpdateKnowledgeDto) {
    return this.knowledge.update(user, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: User, @Param('id') id: string) {
    return this.knowledge.remove(user, id);
  }
}
