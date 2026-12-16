import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AiCoreModule } from './ai/ai-core.module';
import { AiModule } from './ai/ai.module';
import { AuthModule } from './auth/auth.module';
import { AllExceptionsFilter, tooManyRequestsMessage } from './common/filters/all-exceptions.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RagSyncInterceptor } from './common/interceptors/rag-sync.interceptor';
import { AppConfig } from './config/app-config';
import { AppConfigModule } from './config/config.module';
import { CalendarModule } from './calendar/calendar.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { DatabaseModule } from './database/database.module';
import { FollowUpsModule } from './follow-ups/follow-ups.module';
import { HealthModule } from './health/health.module';
import { ImportExportModule } from './import-export/import-export.module';
import { InvoicesModule } from './invoices/invoices.module';
import { KnowledgeModule } from './knowledge/knowledge.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ProjectsModule } from './projects/projects.module';
import { ProspectsModule } from './prospects/prospects.module';
import { ReportsModule } from './reports/reports.module';
import { SearchModule } from './search/search.module';
import { TasksModule } from './tasks/tasks.module';
import { TimeEntriesModule } from './time-entries/time-entries.module';
import { UsersModule } from './users/users.module';
import { TemplatesModule } from './templates/templates.module';
import { ViewsModule } from './views/views.module';

@Module({
  imports: [
    AppConfigModule,
    DatabaseModule,
    JwtModule.registerAsync({
      global: true,
      inject: [AppConfig],
      useFactory: (config: AppConfig) => ({
        secret: config.jwtSecret,
        signOptions: { expiresIn: config.jwtExpiresIn as never },
      }),
    }),
    ThrottlerModule.forRootAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => ({
        throttlers: [{ name: 'default', ttl: 60_000, limit: config.rateLimit }],
        // The library's default message is "ThrottlerException: Too Many Requests" (a class name).
        errorMessage: (_ctx: unknown, d: { timeToBlockExpire: number }) => tooManyRequestsMessage(d.timeToBlockExpire),
      }),
    }),
    AiCoreModule,
    UsersModule,
    AuthModule,
    TasksModule,
    ProjectsModule,
    FollowUpsModule,
    ProspectsModule,
    TimeEntriesModule,
    InvoicesModule,
    DashboardModule,
    CalendarModule,
    NotificationsModule,
    ViewsModule,
    ImportExportModule,
    TemplatesModule,
    ReportsModule,
    SearchModule,
    KnowledgeModule,
    AiModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_INTERCEPTOR, useClass: RagSyncInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
