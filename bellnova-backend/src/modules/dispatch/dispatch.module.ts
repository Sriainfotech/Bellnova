import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { FleetModule } from '../fleet/fleet.module';
import { ActionIdempotencyService } from './action-idempotency.service';
import { BookingStateService } from './booking-state.service';
import { CandidateReportService } from './candidate-report.service';
import { HospitalBookingsController, PatientBookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';
import { DispatchController } from './dispatch.controller';
import { DISPATCH_ENTITIES } from './dispatch.entities';
import { DispatchService } from './dispatch.service';
import { DriverController } from './driver.controller';
import { DriverService } from './driver.service';
import { QueueService } from './queue.service';

/**
 * Milestone 3: bookings, dispatch, trip execution and vehicle availability.
 * Owns: bookings, booking_patient_details, booking_status_history,
 * cancellation_reasons, vehicle_availability, dispatch_offers, trip_locations.
 * Uses FleetModule's ComplianceService for live dispatch eligibility.
 */
@Module({
  imports: [TypeOrmModule.forFeature(DISPATCH_ENTITIES), FleetModule, AuditModule],
  controllers: [
    PatientBookingsController,
    HospitalBookingsController,
    DriverController,
    DispatchController,
  ],
  providers: [
    ActionIdempotencyService,
    BookingStateService,
    BookingsService,
    CandidateReportService,
    DispatchService,
    DriverService,
    QueueService,
  ],
  exports: [ActionIdempotencyService, BookingsService, DriverService],
})
export class DispatchModule {}
