import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { Mutex } from './mutex';

/**
 * SQLite through TypeORM uses ONE shared connection: two overlapping transactions would nest as
 * savepoints and could roll back each other's work. Every write therefore goes through `write()`,
 * which serialises transactions with an in-process mutex (SQLite allows a single writer anyway).
 */
@Injectable()
export class DbService {
  private readonly mutex = new Mutex();

  constructor(readonly dataSource: DataSource) {}

  write<T>(fn: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.mutex.runExclusive(() => this.dataSource.transaction(fn));
  }

  get manager(): EntityManager {
    return this.dataSource.manager;
  }
}
