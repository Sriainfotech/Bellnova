import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuditService } from '../audit/audit.service';
import { ACCESS_POLICY_KEY, type AccessPolicy } from './access.decorators';
import type { BellnovaRequest } from './access.types';
import { AccessControlService } from './access-control.service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FORBIDDEN_MESSAGE = 'You do not have permission to perform this action';

/** Express route pattern (e.g. /api/v1/organizations/:organizationId), never the raw URL. */
const routePath = (request: BellnovaRequest): string =>
  (request.route as { path?: string } | undefined)?.path ?? '?';

/**
 * Global authorisation guard (runs after AuthenticationGuard).
 *
 * - Deny by default: a route without an access policy is rejected.
 * - Organisation-scoped routes are allowed only with an ACTIVE membership in
 *   the ACTIVE organisation from the URL holding the required permission.
 *   Non-members get the same 403 whether or not the organisation exists.
 * - Platform-wide permissions may reach any organisation; each such access is
 *   written to the audit log as a platform override.
 */
@Injectable()
export class AuthorizationGuard implements CanActivate {
  private readonly logger = new Logger(AuthorizationGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly accessControl: AccessControlService,
    private readonly audit: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // WebSocket traffic is authenticated and authorised by the real-time gateway.
    if (context.getType() !== 'http') return true;
    const policy = this.reflector.getAllAndOverride<AccessPolicy | undefined>(ACCESS_POLICY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const request = context.switchToHttp().getRequest<BellnovaRequest>();

    if (!policy) {
      this.logger.error(
        `Route ${request.method} ${routePath(request)} has no access policy; request denied`,
      );
      throw new ForbiddenException(FORBIDDEN_MESSAGE);
    }
    if (policy.kind === 'public') return true;

    const principal = request.auth;
    if (!principal) {
      // AuthenticationGuard rejects unauthenticated requests first; this is a safety net.
      throw new ForbiddenException(FORBIDDEN_MESSAGE);
    }
    if (policy.kind === 'authenticated') return true;

    if (policy.scope === 'platform') {
      const platform = await this.accessControl.getPlatformPermissions(principal.userId);
      if (!platform.has(policy.permission)) throw new ForbiddenException(FORBIDDEN_MESSAGE);
      request.access = { organizationId: null, viaPlatformOverride: false, permissions: platform };
      return true;
    }

    const organizationId = request.params[policy.organizationParam];
    if (typeof organizationId !== 'string' || !UUID_PATTERN.test(organizationId)) {
      throw new ForbiddenException(FORBIDDEN_MESSAGE);
    }

    const permissions = await this.accessControl.getOrganizationPermissions(
      principal.userId,
      organizationId,
    );
    if (permissions.has(policy.permission)) {
      request.access = { organizationId, viaPlatformOverride: false, permissions };
      return true;
    }

    if (policy.platformPermission) {
      const platform = await this.accessControl.getPlatformPermissions(principal.userId);
      if (platform.has(policy.platformPermission)) {
        if (!(await this.accessControl.organizationExists(organizationId))) {
          throw new NotFoundException('Organization not found');
        }
        await this.audit.record({
          action: 'access.platform_override',
          entityType: 'organization',
          entityId: organizationId,
          organizationId,
          actorUserId: principal.userId,
          platformOverride: true,
          metadata: {
            permission: policy.platformPermission,
            method: request.method,
            route: routePath(request),
          },
        });
        request.access = { organizationId, viaPlatformOverride: true, permissions: new Set() };
        return true;
      }
    }

    throw new ForbiddenException(FORBIDDEN_MESSAGE);
  }
}
