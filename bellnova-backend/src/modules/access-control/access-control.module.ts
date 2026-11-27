import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AccessControlService } from './access-control.service';
import { AuthorizationGuard } from './authorization.guard';

/**
 * Authorisation (RBAC + organisation isolation). The guard is registered
 * globally in AppModule, AFTER AuthenticationGuard.
 */
@Module({
  imports: [AuditModule],
  providers: [AccessControlService, AuthorizationGuard],
  exports: [AccessControlService, AuthorizationGuard],
})
export class AccessControlModule {}
