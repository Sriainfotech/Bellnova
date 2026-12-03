import { describe, expect, it } from 'vitest';
import { canOpen, landingPath, screenById, screenForPath } from '@/screens/registry';
import { heldPermissions, platformOrganizationId, safeReturnPath, type Me } from './permissions';

const me = (overrides: Partial<Me> = {}): Me => ({
  id: 'u1',
  phone: '+91******0001',
  displayName: 'Demo',
  memberships: [],
  platformPermissions: [],
  mfa: { required: false, enrolled: false, backupCodesRemaining: 0, resetRequired: false },
  ...overrides,
});

describe('safeReturnPath', () => {
  it('keeps paths inside the app', () => {
    expect(safeReturnPath('/admin/access')).toBe('/admin/access');
  });
  it.each([
    '//evil.example',
    'https://evil.example',
    '/\\evil',
    '/login',
    '/session/verify',
    '',
    null,
  ])('refuses %s', (value) => {
    expect(safeReturnPath(value as string | null)).toBeNull();
  });
});

describe('permissions and landing', () => {
  it('reads held permissions defensively', () => {
    expect(heldPermissions(null)).toEqual([]);
    expect(heldPermissions(me({ platformPermissions: ['platform.fleet.read'] }))).toEqual([
      'platform.fleet.read',
    ]);
  });

  it('finds the staff organisation only from an ACTIVE platform membership', () => {
    const membership = (status: 'ACTIVE' | 'SUSPENDED') => ({
      membershipId: 'm1',
      organizationId: 'org-1',
      organizationName: 'Bellnova',
      organizationType: 'PLATFORM' as const,
      status,
      roles: ['SUPER_ADMIN'],
    });
    expect(platformOrganizationId(me({ memberships: [membership('ACTIVE')] }))).toBe('org-1');
    expect(platformOrganizationId(me({ memberships: [membership('SUSPENDED')] }))).toBeNull();
  });

  it('lands each person in the first area they can open, and on Security when none', () => {
    const admin = screenById('A-01')!;
    const finance = screenById('F-01')!;
    expect(landingPath([...admin.permissions])).toBe(admin.route);
    expect(landingPath([...finance.permissions])).toBe(finance.route);
    expect(landingPath([])).toBe('/account/security');
  });

  it('an empty permission list never opens a permissioned screen', () => {
    expect(canOpen(screenById('A-08')!, [])).toBe(false);
    expect(canOpen(screenById('S-01')!, [])).toBe(true);
  });

  it('maps addresses to screens, static before dynamic', () => {
    expect(screenForPath('/admin/access/')?.id).toBe('A-08');
    expect(screenForPath('/no/such/page')).toBeUndefined();
  });
});
