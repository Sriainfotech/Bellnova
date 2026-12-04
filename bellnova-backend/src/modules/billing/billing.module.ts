import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NodeEnvironment } from '../../config/env.validation';
import type { AppConfigService } from '../../config/config.helpers';
import { AuditModule } from '../audit/audit.module';
import { DispatchModule } from '../dispatch/dispatch.module';
import { NotificationsModule } from '../notifications/notifications.module';
import {
  DevelopmentGatewayAdapter,
  PAYMENT_GATEWAY,
  type PaymentGatewayAdapter,
} from './adapters/payment-gateway.adapter';
import {
  FinanceController,
  HospitalBillingController,
  PartnerBillingController,
  PatientBillingController,
  PaymentWebhooksController,
} from './billing.controller';
import { BILLING_ENTITIES } from './billing.entities';
import { BillingService } from './billing.service';
import { FinanceConsoleController } from './finance-console.controller';
import { FinanceConsoleService } from './finance-console.service';
import { HospitalInvoicesService } from './hospital-invoices.service';
import { LedgerService } from './ledger.service';
import { PaymentsService } from './payments.service';
import { SettlementsService } from './settlements.service';
import { TariffsService } from './tariffs.service';

/**
 * Milestone 4: tariffs, quotes, invoices, payments, ledger and settlements.
 * Owns all tables created by CreateBillingLedger. Listens to dispatch through
 * domain events; dispatch never depends on billing.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature(BILLING_ENTITIES),
    DispatchModule,
    AuditModule,
    NotificationsModule,
  ],
  controllers: [
    PatientBillingController,
    HospitalBillingController,
    PartnerBillingController,
    FinanceController,
    FinanceConsoleController,
    PaymentWebhooksController,
  ],
  providers: [
    TariffsService,
    BillingService,
    PaymentsService,
    SettlementsService,
    FinanceConsoleService,
    HospitalInvoicesService,
    LedgerService,
    {
      provide: PAYMENT_GATEWAY,
      inject: [ConfigService],
      useFactory: (config: AppConfigService): PaymentGatewayAdapter | null => {
        if (config.get('PAYMENT_PROVIDER', { infer: true }) !== 'test') return null;
        // Defence in depth: config validation already refuses the test provider when deployed.
        const env = config.get('NODE_ENV', { infer: true });
        if (env !== NodeEnvironment.Development && env !== NodeEnvironment.Test) {
          throw new Error('The development payment gateway is not allowed in this environment');
        }
        return new DevelopmentGatewayAdapter();
      },
    },
  ],
})
export class BillingModule {}
