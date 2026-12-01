import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { FleetModule } from '../fleet/fleet.module';
import { BookingStateService } from './booking-state.service';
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
  providers: [BookingStateService, BookingsService, DispatchService, DriverService, QueueService],
  exports: [BookingsService, DriverService],
})
export class DispatchModule {}
