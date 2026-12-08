import { Module } from '@nestjs/common';
import { AccessControlModule } from '../access-control/access-control.module';
import { AuditModule } from '../audit/audit.module';
import { FleetModule } from '../fleet/fleet.module';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { RollupService } from './rollup.service';
import { SavedViewsService } from './saved-views.service';

/**
 * Phase 6: analytics over a daily rollup plus live counts. Reads other modules' tables and writes only its own
 * (`analytics_daily_metrics`, `analytics_saved_views`).
 */
@Module({
  imports: [AccessControlModule, AuditModule, FleetModule],
  controllers: [AnalyticsController],
  providers: [AnalyticsService, RollupService, SavedViewsService],
  exports: [RollupService],
})
export class AnalyticsModule {}
