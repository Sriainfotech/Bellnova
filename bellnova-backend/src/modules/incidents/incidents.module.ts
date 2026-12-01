import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { DispatchModule } from '../dispatch/dispatch.module';
import { ComplaintsService } from './complaints.service';
import {
  HospitalComplaintsController,
  PatientComplaintsController,
  StaffComplaintsController,
} from './complaints.controller';
import {
  CommandIncidentsController,
  CrewIncidentsController,
  EscalationBoardController,
  FleetIncidentsController,
  IncidentCategoriesController,
} from './incidents.controller';
import { INCIDENT_ENTITIES } from './incidents.entities';
import { IncidentsService } from './incidents.service';

/**
 * Milestone 6: incidents, escalation, complaints and trip feedback.
 * Owns: incident_categories, incidents, incident_events, incident_attachments,
 * complaints, trip_feedback. Uses dispatch's exported services for scoped
 * booking access; notifications react through the audit log.
 */
@Module({
  imports: [TypeOrmModule.forFeature(INCIDENT_ENTITIES), DispatchModule, AuditModule],
  controllers: [
    IncidentCategoriesController,
    CrewIncidentsController,
    FleetIncidentsController,
    CommandIncidentsController,
    EscalationBoardController,
    PatientComplaintsController,
    HospitalComplaintsController,
    StaffComplaintsController,
  ],
  providers: [IncidentsService, ComplaintsService],
})
export class IncidentsModule {}
