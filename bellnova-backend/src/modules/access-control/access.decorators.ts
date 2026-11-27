import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AccessContext, AuthPrincipal, BellnovaRequest } from './access.types';

export const ACCESS_POLICY_KEY = 'bellnova:access-policy';

/**
 * Every route MUST declare exactly one access policy. Routes without one are
 * rejected by AuthorizationGuard (deny by default).
 */
export type AccessPolicy =
  | { kind: 'public' }
  | { kind: 'authenticated' }
  | {
      kind: 'permission';
      permission: string;
      scope: 'organization';
      /** Route parameter holding the organisation ID. */
      organizationParam: string;
      /** Platform-wide permission that grants access to ANY organisation (audited). */
      platformPermission?: string;
    }
  | { kind: 'permission'; permission: string; scope: 'platform' };

/** Typed so that every policy object is checked against AccessPolicy at compile time. */
const setPolicy = (policy: AccessPolicy) => SetMetadata(ACCESS_POLICY_KEY, policy);

/** No authentication required (health checks, OTP login, token refresh). */
export const Public = () => setPolicy({ kind: 'public' });

/** Any authenticated user acting on their OWN data (profile, own sessions). */
export const Authenticated = () => setPolicy({ kind: 'authenticated' });

/**
 * Requires `permission` within the organisation named by the route parameter.
 * The organisation ID from the URL is never trusted: the server checks the
 * caller's ACTIVE membership in that ACTIVE organisation and its roles.
 */
export const RequireOrganizationPermission = (
  permission: string,
  options: { organizationParam?: string; platformPermission?: string } = {},
) =>
  setPolicy({
    kind: 'permission',
    permission,
    scope: 'organization',
    organizationParam: options.organizationParam ?? 'organizationId',
    platformPermission: options.platformPermission,
  });

/** Requires a platform-wide permission (held through the PLATFORM organisation). */
export const RequirePlatformPermission = (permission: string) =>
  setPolicy({ kind: 'permission', permission, scope: 'platform' });

export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthPrincipal => {
    const principal = ctx.switchToHttp().getRequest<BellnovaRequest>().auth;
    if (!principal) throw new Error('CurrentPrincipal used on a route without authentication');
    return principal;
  },
);

export const CurrentAccess = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AccessContext => {
    const access = ctx.switchToHttp().getRequest<BellnovaRequest>().access;
    if (!access) throw new Error('CurrentAccess used on a route without a permission policy');
    return access;
  },
);
