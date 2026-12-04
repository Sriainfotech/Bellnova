import type { components } from '@/api/schema';

export type Me = components['schemas']['MeResponse'];

/** What the signed-in person holds. A UI hint only: the backend enforces every request. */
export function heldPermissions(me: Me | null | undefined): string[] {
  return me?.platformPermissions ?? [];
}

export function hasPermission(me: Me | null | undefined, permission: string): boolean {
  return heldPermissions(me).includes(permission);
}

/** The Bellnova operations organisation (staff memberships live here), if the person belongs to it. */
export function platformOrganizationId(me: Me | null | undefined): string | null {
  return (
    me?.memberships.find((m) => m.organizationType === 'PLATFORM' && m.status === 'ACTIVE')
      ?.organizationId ?? null
  );
}

/** A path is safe to return to after sign-in only when it stays inside this app. */
export function safeReturnPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\'))
    return null;
  if (value.startsWith('/login') || value.startsWith('/session')) return null;
  return value;
}
