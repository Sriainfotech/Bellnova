import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { CatalogueService } from './catalogue.service';
import { ComplianceConsoleController } from './compliance-console.controller';
import { ComplianceConsoleService } from './compliance-console.service';
import { ComplianceAdminController } from './compliance-admin.controller';
import { ComplianceService } from './compliance.service';
import { DocumentsService } from './documents.service';
import { ExpiryService } from './expiry.service';
import { FleetController } from './fleet.controller';
import { FLEET_ENTITIES } from './fleet.entities';
import { FleetService } from './fleet.service';

/**
 * Milestone 2: fleet partners, vehicles, crew compliance, documents and the
 * compliance catalogue. Owns all tables created by CreateFleetCompliance.
 * ComplianceService is exported for the future dispatch module (eligibility).
 */
@Module({
  imports: [TypeOrmModule.forFeature(FLEET_ENTITIES), AuditModule],
  controllers: [FleetController, ComplianceAdminController, ComplianceConsoleController],
  providers: [
    ComplianceService,
    ComplianceConsoleService,
    DocumentsService,
    FleetService,
    CatalogueService,
    ExpiryService,
  ],
  exports: [ComplianceService, ComplianceConsoleService],
})
export class FleetModule {}
