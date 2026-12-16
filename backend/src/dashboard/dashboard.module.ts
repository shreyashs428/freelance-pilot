import { Module } from '@nestjs/common';
import { FollowUpsModule } from '../follow-ups/follow-ups.module';
import { InvoicesModule } from '../invoices/invoices.module';
import { TasksModule } from '../tasks/tasks.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { NextActionsService } from './next-actions.service';
import { OnboardingController } from './onboarding.controller';
import { OnboardingService } from './onboarding.service';

@Module({
  imports: [TasksModule, FollowUpsModule, InvoicesModule],
  controllers: [DashboardController, OnboardingController],
  providers: [DashboardService, NextActionsService, OnboardingService],
})
export class DashboardModule {}
