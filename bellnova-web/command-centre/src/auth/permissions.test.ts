import { describe, expect, it } from 'vitest';
import { canUseConsole, hasPermission, PERMISSION, visibleNav, type Me } from './permissions';

const me = (platformPermissions: string[]): Me => ({
  id: 'u1',
  phone: '+919999900001',
  displayName: null,
  memberships: [],
  platformPermissions,
  mfa: { required: false, enrolled: false, backupCodesRemaining: 0, resetRequired: false },
});

describe('permissions (display hints only)', () => {
  it('shows only the screens the backend says the person may read', () => {
    const items = visibleNav(me([PERMISSION.dispatchRead]));
    expect(items.map((i) => i.href)).toEqual(['/', '/dispatch']);
  });

  it('shows the audit screen to people with audit access', () => {
    expect(visibleNav(me([PERMISSION.auditRead])).map((i) => i.href)).toEqual(['/audit']);
  });

  it('treats a person with no platform permission as having no console access', () => {
    expect(canUseConsole(me([]))).toBe(false);
    expect(canUseConsole(null)).toBe(false);
    expect(canUseConsole(me([PERMISSION.incidentsRead]))).toBe(true);
  });

  it('hasPermission is false without a profile', () => {
    expect(hasPermission(undefined, PERMISSION.dispatchRead)).toBe(false);
  });
});
