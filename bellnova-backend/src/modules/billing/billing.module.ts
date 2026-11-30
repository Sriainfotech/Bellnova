import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { DispatchModule } from '../dispatch/dispatch.module';
import {
  FinanceController,
  HospitalBillingController,
  PartnerBillingController,
  PatientBillingController,
  PaymentWebhooksController,
} from './billing.controller';
import { BILLING_ENTITIES } from './billing.entities';
import { BillingService } from './billing.service';
import { PaymentsService } from './payments.service';
import { SettlementsService } from './settlements.service';
import { TariffsService } from './tariffs.service';

/**
 * Milestone 4: tariffs, quotes, invoices, payments, ledger and settlements.
 * Owns all tables created by CreateBillingLedger. Listens to dispatch through
 * domain events; dispatch never depends on billing.
 */
@Module({
  imports: [TypeOrmModule.forFeature(BILLING_ENTITIES), DispatchModule, AuditModule],
  controllers: [
    PatientBillingController,
    HospitalBillingController,
    PartnerBillingController,
    FinanceController,
    PaymentWebhooksController,
  ],
  providers: [TariffsService, BillingService, PaymentsService, SettlementsService],
})
export class BillingModule {}
