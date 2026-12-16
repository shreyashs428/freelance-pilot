import { Injectable } from '@nestjs/common';
import { DbService } from '../common/database/db.service';
import { whereContains } from '../common/utils/sql';
import { Project } from '../projects/project.entity';
import { ProjectsService, type ProjectView } from '../projects/projects.service';
import { Prospect } from '../prospects/prospect.entity';
import { ProspectsService, STAGE_ORDER, type ProspectView } from '../prospects/prospects.service';
import { Task } from '../tasks/task.entity';
import { TASK_STATUS_ORDER, TasksService, type TaskView } from '../tasks/tasks.service';
import type { User } from '../users/user.entity';

export interface SearchResults {
  tasks: TaskView[];
  prospects: ProspectView[];
  projects: ProjectView[];
}

const LIMIT = 5;

/** Case-insensitive substring search (LIKE, wildcards escaped), max 5 results per type. */
@Injectable()
export class SearchService {
  constructor(
    private readonly db: DbService,
    private readonly tasks: TasksService,
    private readonly prospects: ProspectsService,
    private readonly projects: ProjectsService,
  ) {}

  async search(user: User, q: string | undefined): Promise<SearchResults> {
    const term = (q ?? '').trim();
    if (!term) return { tasks: [], prospects: [], projects: [] };
    const m = this.db.manager;
    const userId = user.id;
    const [tasks, prospects, projects] = await Promise.all([
      whereContains(m.createQueryBuilder(Task, 't').where('t.userId = :userId', { userId }), ['t.title', 't.description'], term)
        .orderBy(`CASE WHEN t.status = 'done' THEN 1 ELSE 0 END`, 'ASC')
        .addOrderBy(TASK_STATUS_ORDER, 'ASC')
        .addOrderBy('t.updatedAt', 'DESC')
        .take(LIMIT)
        .getMany(),
      whereContains(m.createQueryBuilder(Prospect, 'p').where('p.userId = :userId', { userId }), ['p.name', 'p.company', 'p.email', 'p.notes'], term)
        .orderBy(STAGE_ORDER('p'), 'ASC')
        .addOrderBy('p.updatedAt', 'DESC')
        .take(LIMIT)
        .getMany(),
      whereContains(m.createQueryBuilder(Project, 'p').where('p.userId = :userId', { userId }), ['p.name'], term)
        .orderBy('p.updatedAt', 'DESC')
        .take(LIMIT)
        .getMany(),
    ]);
    const [t, p, pr] = await Promise.all([
      this.tasks.present(userId, tasks),
      this.prospects.present(userId, prospects),
      this.projects.present(userId, projects),
    ]);
    return { tasks: t, prospects: p, projects: pr };
  }
}
