import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { ProspectsModule } from '../prospects/prospects.module';
import { TasksModule } from '../tasks/tasks.module';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

@Module({
  imports: [TasksModule, ProspectsModule, ProjectsModule],
  controllers: [SearchController],
  providers: [SearchService],
})
export class SearchModule {}
