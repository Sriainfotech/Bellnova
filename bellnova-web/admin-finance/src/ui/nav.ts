import type { IconName } from '@bellnova/ui';
import type { AppArea } from '@/screens/registry';

/**
 * How the sidebar groups each area's screens, and the icon for each screen. Presentation only: which screens
 * exist, their routes and who may open them stay in `screens/registry.ts` (and the backend decides for real).
 * A screen of the area that is not listed here still appears, in a final "More" group, so nothing can vanish.
 */
export type NavGroup = { label: string; screenIds: readonly string[] };

export const NAV_GROUPS: Partial<Record<AppArea, readonly NavGroup[]>> = {
  admin: [
    { label: 'Overview', screenIds: ['A-01'] },
    { label: 'Organisations', screenIds: ['A-02', 'A-03'] },
    { label: 'Compliance', screenIds: ['A-04', 'A-05', 'A-06', 'A-07'] },
    { label: 'Platform', screenIds: ['A-08', 'A-09', 'A-10', 'A-11'] },
  ],
  finance: [
    { label: 'Overview', screenIds: ['F-01'] },
    { label: 'Pricing', screenIds: ['F-02', 'F-03'] },
    { label: 'Money in', screenIds: ['F-04', 'F-05'] },
    { label: 'Books and payouts', screenIds: ['F-06', 'F-07', 'F-08'] },
    { label: 'Reporting', screenIds: ['F-09'] },
  ],
  analytics: [
    { label: 'Overview', screenIds: ['N-01'] },
    { label: 'Views', screenIds: ['N-02', 'N-03', 'N-04', 'N-05', 'N-06', 'N-07'] },
    { label: 'Exports', screenIds: ['N-08'] },
  ],
};

export const SCREEN_ICONS: Record<string, IconName> = {
  'A-01': 'dashboard',
  'A-02': 'building',
  'A-03': 'hospital',
  'A-04': 'ambulance',
  'A-05': 'users',
  'A-06': 'calendar',
  'A-07': 'shield',
  'A-08': 'key',
  'A-09': 'sliders',
  'A-10': 'clipboard',
  'A-11': 'bell',
  'F-01': 'wallet',
  'F-02': 'tag',
  'F-03': 'percent',
  'F-04': 'card',
  'F-05': 'file',
  'F-06': 'book',
  'F-07': 'banknote',
  'F-08': 'scale',
  'F-09': 'report',
  'N-01': 'trend',
  'N-02': 'activity',
  'N-03': 'ambulance',
  'N-04': 'award',
  'N-05': 'route',
  'N-06': 'pie',
  'N-07': 'star',
  'N-08': 'download',
};

export const AREA_ICONS: Partial<Record<AppArea, IconName>> = {
  admin: 'shield',
  finance: 'wallet',
  analytics: 'trend',
};

/** Groups the given screens; anything not placed in a group goes in "More". */
export function groupScreens<T extends { id: string }>(
  area: AppArea,
  screens: readonly T[],
): { label: string; screens: T[] }[] {
  const groups = NAV_GROUPS[area] ?? [];
  const placed = new Set<string>();
  const result = groups
    .map((g) => {
      const items = g.screenIds
        .map((id) => screens.find((s) => s.id === id))
        .filter((s): s is T => !!s);
      items.forEach((s) => placed.add(s.id));
      return { label: g.label, screens: items };
    })
    .filter((g) => g.screens.length > 0);
  const rest = screens.filter((s) => !placed.has(s.id));
  if (rest.length > 0) result.push({ label: groups.length ? 'More' : '', screens: rest });
  return result;
}

/** Initials for the avatar: first letters of the first two words, or of the phone's last digits. */
export function initialsOf(name: string | null | undefined): string {
  const words = (name ?? '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '·';
  return words
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}
