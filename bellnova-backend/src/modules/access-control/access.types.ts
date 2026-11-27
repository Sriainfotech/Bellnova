import type { Request } from 'express';

/** Set by AuthenticationGuard on every authenticated request. */
export interface AuthPrincipal {
  userId: string;
  sessionId: string;
}

/** Set by AuthorizationGuard for organisation-scoped routes. */
export interface AccessContext {
  /** The organisation the request acts on, verified on the server. */
  organizationId: string | null;
  /** True when access was granted through a platform-wide permission. */
  viaPlatformOverride: boolean;
  /** Permissions the user holds in that organisation (empty for platform overrides). */
  permissions: ReadonlySet<string>;
}

export interface BellnovaRequest extends Request {
  auth?: AuthPrincipal;
  access?: AccessContext;
}
