import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { NodeEnvironment } from '../../config/env.validation';
import { AuditModule } from '../audit/audit.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { EventProcessorService } from './event-processor.service';
import { NotificationsAdminController, NotificationsController } from './notifications.controller';
import { NOTIFICATION_ENTITIES } from './notifications.entities';
import { NotificationsService } from './notifications.service';
import {
  DevelopmentEmailProvider,
  DevelopmentPushProvider,
  DevelopmentSmsProvider,
  EMAIL_PROVIDER,
  type EmailProvider,
  PUSH_PROVIDER,
  type PushProvider,
  SMS_PROVIDER,
  type SmsProvider,
} from './providers';

const DEV_ENVIRONMENTS = [NodeEnvironment.Development, NodeEnvironment.Test];

/** Defence in depth: config validation already refuses dev adapters when deployed. */
function devOnly<T>(config: AppConfigService, factory: () => T): T {
  if (!DEV_ENVIRONMENTS.includes(config.get('NODE_ENV', { infer: true }))) {
    throw new Error('Development notification adapters are not allowed in this environment');
  }
  return factory();
}

/** Milestone 5: notification templates, outbox, delivery and event processing. */
@Module({
  imports: [TypeOrmModule.forFeature(NOTIFICATION_ENTITIES), RealtimeModule, AuditModule],
  controllers: [NotificationsController, NotificationsAdminController],
  providers: [
    NotificationsService,
    EventProcessorService,
    {
      provide: SMS_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: AppConfigService): SmsProvider | null =>
        config.get('NOTIFICATIONS_SMS_PROVIDER', { infer: true }) === 'development'
          ? devOnly(config, () => new DevelopmentSmsProvider())
          : null,
    },
    {
      provide: PUSH_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: AppConfigService): PushProvider | null =>
        config.get('NOTIFICATIONS_PUSH_PROVIDER', { infer: true }) === 'development'
          ? devOnly(config, () => new DevelopmentPushProvider())
          : null,
    },
    {
      provide: EMAIL_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: AppConfigService): EmailProvider | null =>
        config.get('NOTIFICATIONS_EMAIL_PROVIDER', { infer: true }) === 'development'
          ? devOnly(config, () => new DevelopmentEmailProvider())
          : null,
    },
  ],
  exports: [EventProcessorService, NotificationsService],
})
export class NotificationsModule {}
