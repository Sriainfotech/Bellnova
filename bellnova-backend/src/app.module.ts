import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter';
import { DomainEventsModule } from './common/events/domain-events';
import { JobsModule } from './common/jobs/jobs.module';
import { RequestLoggingMiddleware } from './common/logging/request-logging.middleware';
import { CorrelationIdMiddleware } from './common/request-context/correlation-id.middleware';
import { validateEnvironment } from './config/env.validation';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { AccessControlModule } from './modules/access-control/access-control.module';
import { AuthorizationGuard } from './modules/access-control/authorization.guard';
import { AccountModule } from './modules/account/account.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { AuthenticationGuard } from './modules/auth/authentication.guard';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { BillingModule } from './modules/billing/billing.module';
import { IamModule } from './modules/iam/iam.module';
import { MetaModule } from './modules/platform-meta/meta.module';
import { IncidentsModule } from './modules/incidents/incidents.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { DispatchModule } from './modules/dispatch/dispatch.module';
import { FleetModule } from './modules/fleet/fleet.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { PlatformConfigModule } from './modules/platform-config/platform-config.module';
import { RolesModule } from './modules/roles/roles.module';
import { UsersModule } from './modules/users/users.module';
import { RedisModule } from './redis/redis.module';
import { StorageModule } from './storage/storage.module';

/**
 * Root module of the Bellnova modular monolith.
 *
 * Domain modules live under src/modules/ (see docs/architecture/BACKEND_MODULES.md).
 *
 * Global guards run in the order listed: AuthenticationGuard (who are you?)
 * then AuthorizationGuard (deny by default; organisation isolation; RBAC).
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      // Real environment variables always take precedence over the .env file.
      envFilePath: ['.env'],
      validate: validateEnvironment,
    }),
    DatabaseModule,
    DomainEventsModule,
    JobsModule,
    RedisModule,
    StorageModule,
    HealthModule,
    AuditModule,
    UsersModule,
    RolesModule,
    OrganizationsModule,
    AuthModule,
    AccessControlModule,
    AccountModule,
    FleetModule,
    DispatchModule,
    AnalyticsModule,
    BillingModule,
    RealtimeModule,
    NotificationsModule,
    IncidentsModule,
    IamModule,
    PlatformConfigModule,
    MetaModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_GUARD, useExisting: AuthenticationGuard },
    { provide: APP_GUARD, useExisting: AuthorizationGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Order matters: the correlation ID must exist before anything logs.
    consumer
      .apply(CorrelationIdMiddleware, RequestLoggingMiddleware)
      .forRoutes({ path: '*path', method: RequestMethod.ALL });
  }
}
