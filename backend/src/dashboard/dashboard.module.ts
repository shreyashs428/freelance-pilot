import { Module } from '@nestjs/common';
import { FollowUpsModule } from '../follow-ups/follow-ups.module';
import { InvoicesModule } from '../invoices/invoices.module';
import { TasksModule } from '../tasks/tasks.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { NextActionsService } from './next-actions.service';

@Module({
  imports: [TasksModule, FollowUpsModule, InvoicesModule],
  controllers: [DashboardController],
  providers: [DashboardService, NextActionsService],
})
export class DashboardModule {}
