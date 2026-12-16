import { Module } from '@nestjs/common';
import { ProspectsModule } from '../prospects/prospects.module';
import { TasksModule } from '../tasks/tasks.module';
import { ImportExportController } from './import-export.controller';
import { ImportExportService } from './import-export.service';

@Module({
  imports: [ProspectsModule, TasksModule],
  controllers: [ImportExportController],
  providers: [ImportExportService],
})
export class ImportExportModule {}
