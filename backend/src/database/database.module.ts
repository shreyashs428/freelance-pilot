import { mkdirSync } from 'fs';
import { dirname, resolve } from 'path';
import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppConfig } from '../config/app-config';
import { DbService } from '../common/database/db.service';
import { ENTITIES } from './entities';
import { registerSqlFunctions, type SqliteHandle } from './sql-functions';

@Global()
@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => {
        const inMemory = config.databasePath === ':memory:';
        if (!inMemory) mkdirSync(dirname(resolve(config.databasePath)), { recursive: true });
        return {
          type: 'better-sqlite3' as const,
          database: config.databasePath,
          entities: ENTITIES,
          // Schema is derived from the entities. Fine for a single-user local app; use migrations for multi-instance deploys.
          synchronize: true,
          enableWAL: !inMemory,
          prepareDatabase: (db: SqliteHandle) => {
            db.pragma('foreign_keys = ON');
            db.pragma('busy_timeout = 5000');
            registerSqlFunctions(db);
          },
          logging: false,
        };
      },
    }),
  ],
  providers: [DbService],
  exports: [DbService],
})
export class DatabaseModule {}
