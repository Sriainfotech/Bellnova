import type { components } from '@/api/schema';

export type Me = components['schemas']['MeResponse'];

/**
 * What a screen needs. These are the backend's own permission codes (see the permission seed
 * migrations). The list only decides what to SHOW; the backend still enforces every request and the
 * UI handles its 403 answers.
 */
export const PERMISSION = {
  dispatchRead: 'platform.dispatch.read',
  dispatchManage: 'platform.dispatch.manage',
  dispatchOverride: 'platform.dispatch.override',
  incidentsRead: 'platform.incidents.read',
  incidentsManage: 'platform.incidents.manage',
  incidentsClose: 'platform.incidents.close',
  complaintsRead: 'platform.complaints.read',
  auditRead: 'platform.audit.read',
} as const;

export type NavItem = { href: string; label: string; permission: string };

/** The console's screens; a screen appears only for people the backend says may read it. */
export const NAV_ITEMS: readonly NavItem[] = [
  { href: '/', label: 'Live operations', permission: PERMISSION.dispatchRead },
  { href: '/dispatch', label: 'Dispatch', permission: PERMISSION.dispatchRead },
  { href: '/escalations', label: 'Escalations', permission: PERMISSION.incidentsRead },
  { href: '/audit', label: 'Audit', permission: PERMISSION.auditRead },
];

export function hasPermission(me: Me | null | undefined, permission: string): boolean {
  return !!me && me.platformPermissions.includes(permission);
}

/** A person may use the Command Centre when they hold at least one console permission. */
export function canUseConsole(me: Me | null | undefined): boolean {
  return NAV_ITEMS.some((item) => hasPermission(me, item.permission));
}

export function visibleNav(me: Me | null | undefined): NavItem[] {
  return NAV_ITEMS.filter((item) => hasPermission(me, item.permission));
}
