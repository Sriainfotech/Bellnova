import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  APP_AREAS,
  canOpen,
  landingPath,
  SCREENS,
  screenById,
  screenForPath,
  screensOfArea,
} from './registry';

/** The roadmap's screen catalogue (docs/roadmap, section 8) is the source of truth for screen IDs. */
function catalogueIds(): string[] {
  const html = readFileSync(
    path.resolve(__dirname, '../../../../docs/roadmap/belnova-admin-console-roadmap.html'),
    'utf8',
  );
  const block = /const SCREENS = \[\n([\s\S]*?)\n\];/.exec(html)?.[1] ?? '';
  return [...block.matchAll(/^\s*\["([^"]+)"/gm)].map((m) => m[1] as string);
}

describe('screen registry', () => {
  it('has every screen ID of the roadmap catalogue exactly once (the Shell is not a screen)', () => {
    const expected = catalogueIds().filter((id) => id !== 'Shell');
    expect(expected.length).toBeGreaterThan(40);
    const have = SCREENS.map((s) => s.id);
    expect([...have].sort()).toEqual([...expected].sort());
    expect(new Set(have).size).toBe(have.length);
  });

  it('keeps detail screens next to their parent with the .2 suffix', () => {
    for (const s of SCREENS.filter((x) => x.id.endsWith('.2'))) {
      expect(screenById(s.id.replace('.2', ''))).toBeDefined();
      expect(s.route).toContain('[');
    }
  });

  it('finds the screen for a browser path', () => {
    expect(screenForPath('/admin/access')?.id).toBe('A-08');
    expect(screenForPath('/admin/partners/0d4f2c')?.id).toBe('A-02.2');
    expect(screenForPath('/admin/partners')?.id).toBe('A-02');
    expect(screenForPath('/finance/payments/BK-1042')?.id).toBe('F-04.2');
    expect(screenForPath('/nowhere')).toBeUndefined();
  });

  it('shows a screen only to people holding one of its permissions', () => {
    const access = screenById('A-08');
    if (!access) throw new Error('A-08 missing');
    expect(canOpen(access, ['platform.memberships.read'])).toBe(true);
    expect(canOpen(access, ['platform.finance.read'])).toBe(false);
    const security = screenById('S-01');
    if (!security) throw new Error('S-01 missing');
    expect(canOpen(security, [])).toBe(true);
  });

  it('lands each role on its own area', () => {
    expect(landingPath(['platform.fleet.read', 'platform.finance.read'])).toBe('/admin');
    expect(landingPath(['platform.finance.read'])).toBe('/finance');
    expect(landingPath([])).toBe('/account/security');
  });

  it('has a home screen for every app area and lists them without detail screens', () => {
    for (const a of APP_AREAS) {
      expect(screenById(a.home)?.area).toBe(a.area);
      expect(screensOfArea(a.area).some((s) => s.id.endsWith('.2'))).toBe(false);
    }
  });
});
