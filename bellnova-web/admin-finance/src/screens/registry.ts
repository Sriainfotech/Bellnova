/**
 * Every screen of the Admin / Finance Console, by its fixed ID (roadmap rule 10: IDs never change).
 * One entry per ID: the route, the app area, the permission(s) that decide who sees it, and the phase
 * that builds it. Screens of later phases render a labelled "Coming in Phase N" placeholder that is
 * still permission-checked, so the screen map (S-03) is complete from the first phase.
 *
 * `permissions` lists the backend's own permission codes; holding ANY of them shows the screen. An empty
 * list means any signed-in person. It decides what to SHOW: the backend enforces every request.
 */
export type AppArea = 'auth' | 'account' | 'admin' | 'finance' | 'analytics';

export type ScreenDef = {
  id: string;
  title: string;
  area: AppArea;
  /** Next.js route pattern; dynamic segments in [brackets] (detail screens have the .2 suffix). */
  route: string;
  permissions: readonly string[];
  /** Roadmap phase that builds the screen (1-6). */
  phase: 1 | 2 | 3 | 4 | 5 | 6;
  /** True once the screen itself exists, not just its placeholder. */
  built: boolean;
};

const p = {
  fleetRead: 'platform.fleet.read',
  complianceReview: 'platform.compliance.review',
  complianceConfigure: 'platform.compliance.configure',
  orgsRead: 'platform.organizations.read',
  orgsManage: 'platform.organizations.manage',
  configRead: 'platform.config.read',
  membershipsRead: 'platform.memberships.read',
  notifications: 'platform.notifications.manage',
  audit: 'platform.audit.read',
  financeRead: 'platform.finance.read',
  analyticsRead: 'platform.analytics.read',
  configApprove: 'platform.config.approve',
} as const;

/**
 * Who sees which analytics screen (Phase 6, P6-D1). The backend's role table decides for real (E6.12 and a 403); these
 * lists only decide what to SHOW, and are chosen so the menu matches it: platform.analytics.read is held by Super Admin,
 * Compliance & Quality and Finance (overview, partners, reports); platform.fleet.read by Super Admin and Compliance &
 * Quality (operations, supply, quality); platform.finance.read by Super Admin and Finance (finance analytics);
 * platform.config.approve by Super Admin alone (channels).
 */
const ANALYTICS_ALL = [p.analyticsRead] as const;
const ANALYTICS_OPERATIONS = [p.fleetRead] as const;

const auth = (id: string, title: string, route: string): ScreenDef => ({
  id,
  title,
  area: 'auth',
  route,
  permissions: [],
  phase: 1,
  built: true,
});

export const SCREENS: readonly ScreenDef[] = [
  // Authentication (public screens; AU-12 and AU-11 are also shown inside the console)
  auth('AU-01', 'Sign in', '/login'),
  auth('AU-02', 'Two-step verification', '/login'),
  auth('AU-03', "Can't sign in", '/recovery'),
  auth('AU-04', 'Request sent', '/recovery/sent'),
  auth('AU-05', 'Set up two-step again after recovery', '/login'),
  auth('AU-06', 'Two-step reset complete', '/login'),
  auth('AU-07', 'Confirm your name', '/welcome'),
  auth('AU-08', 'Set up two-step verification', '/login'),
  auth('AU-09', 'Two-step set-up required after a reset', '/login'),
  auth('AU-10', 'Account locked', '/locked'),
  auth('AU-11', 'Session expired', '/session-expired'),
  {
    id: 'AU-12',
    title: 'Access denied',
    area: 'auth',
    route: '/forbidden',
    permissions: [],
    phase: 1,
    built: true,
  },

  // Account and navigation
  {
    id: 'S-01',
    title: 'Profile & security',
    area: 'account',
    route: '/account/security',
    permissions: [],
    phase: 1,
    built: true,
  },
  {
    id: 'S-03',
    title: 'Screen map',
    area: 'account',
    route: '/screen-map',
    permissions: [],
    phase: 1,
    built: true,
  },

  // Admin & Compliance
  {
    id: 'A-01',
    title: 'Dashboard',
    area: 'admin',
    route: '/admin',
    permissions: [p.fleetRead],
    phase: 2,
    built: true,
  },
  {
    id: 'A-02',
    title: 'Partner organisations',
    area: 'admin',
    route: '/admin/partners',
    permissions: [p.fleetRead],
    phase: 2,
    built: true,
  },
  {
    id: 'A-02.2',
    title: 'Partner organisation',
    area: 'admin',
    route: '/admin/partners/[organizationId]',
    permissions: [p.fleetRead],
    phase: 2,
    built: true,
  },
  {
    id: 'A-03',
    title: 'Hospital organisations',
    area: 'admin',
    route: '/admin/hospitals',
    permissions: [p.orgsRead],
    phase: 3,
    built: true,
  },
  {
    id: 'A-03.2',
    title: 'Hospital organisation',
    area: 'admin',
    route: '/admin/hospitals/[organizationId]',
    permissions: [p.orgsRead],
    phase: 3,
    built: true,
  },
  {
    id: 'A-04',
    title: 'Vehicle compliance',
    area: 'admin',
    route: '/admin/vehicles',
    permissions: [p.fleetRead],
    phase: 2,
    built: true,
  },
  {
    id: 'A-04.2',
    title: 'Vehicle',
    area: 'admin',
    route: '/admin/vehicles/[vehicleId]',
    permissions: [p.fleetRead],
    phase: 2,
    built: true,
  },
  {
    id: 'A-05',
    title: 'Driver & crew compliance',
    area: 'admin',
    route: '/admin/crew',
    permissions: [p.fleetRead],
    phase: 2,
    built: true,
  },
  {
    id: 'A-05.2',
    title: 'Crew member',
    area: 'admin',
    route: '/admin/crew/[membershipId]',
    permissions: [p.fleetRead],
    phase: 2,
    built: true,
  },
  {
    id: 'A-06',
    title: 'Expiry & renewals',
    area: 'admin',
    route: '/admin/expiry',
    permissions: [p.complianceReview],
    phase: 3,
    built: true,
  },
  {
    id: 'A-07',
    title: 'Compliance policy',
    area: 'admin',
    route: '/admin/policy',
    permissions: [p.complianceConfigure],
    phase: 2,
    built: true,
  },
  {
    id: 'A-08',
    title: 'Users & access',
    area: 'admin',
    route: '/admin/access',
    permissions: [p.membershipsRead],
    phase: 1,
    built: true,
  },
  {
    id: 'A-09',
    title: 'Master configuration',
    area: 'admin',
    route: '/admin/configuration',
    permissions: [p.configRead],
    phase: 3,
    built: true,
  },
  {
    id: 'A-10',
    title: 'Quality & audit',
    area: 'admin',
    route: '/admin/audit',
    permissions: [p.audit],
    phase: 3,
    built: true,
  },
  {
    id: 'A-11',
    title: 'Notification templates',
    area: 'admin',
    route: '/admin/notifications',
    permissions: [p.notifications],
    phase: 3,
    built: true,
  },

  // Finance & Settlement
  {
    id: 'F-01',
    title: 'Dashboard',
    area: 'finance',
    route: '/finance',
    permissions: [p.financeRead],
    phase: 4,
    built: true,
  },
  {
    id: 'F-02',
    title: 'Tariffs & pricing',
    area: 'finance',
    route: '/finance/tariffs',
    permissions: [p.financeRead],
    phase: 4,
    built: true,
  },
  {
    id: 'F-03',
    title: 'Tax & platform fee',
    area: 'finance',
    route: '/finance/tax-and-fees',
    permissions: [p.financeRead],
    phase: 4,
    built: true,
  },
  {
    id: 'F-04',
    title: 'Payments',
    area: 'finance',
    route: '/finance/payments',
    permissions: [p.financeRead],
    phase: 4,
    built: true,
  },
  {
    id: 'F-04.2',
    title: 'Payment',
    area: 'finance',
    route: '/finance/payments/[bookingId]',
    permissions: [p.financeRead],
    phase: 4,
    built: true,
  },
  {
    id: 'F-05',
    title: 'Invoices',
    area: 'finance',
    route: '/finance/invoices',
    permissions: [p.financeRead],
    phase: 4,
    built: true,
  },
  {
    id: 'F-06',
    title: 'Ledger',
    area: 'finance',
    route: '/finance/ledger',
    permissions: [p.financeRead],
    phase: 4,
    built: true,
  },
  {
    id: 'F-07',
    title: 'Settlements',
    area: 'finance',
    route: '/finance/settlements',
    permissions: [p.financeRead],
    phase: 5,
    built: true,
  },
  {
    id: 'F-08',
    title: 'Reconciliation',
    area: 'finance',
    route: '/finance/reconciliation',
    permissions: [p.financeRead],
    phase: 5,
    built: true,
  },
  {
    id: 'F-09',
    title: 'Finance reports',
    area: 'finance',
    route: '/finance/reports',
    permissions: [p.financeRead],
    phase: 5,
    built: true,
  },

  // Analytics
  {
    id: 'N-01',
    title: 'Overview',
    area: 'analytics',
    route: '/analytics',
    permissions: ANALYTICS_ALL,
    phase: 6,
    built: true,
  },
  {
    id: 'N-02',
    title: 'Operations',
    area: 'analytics',
    route: '/analytics/operations',
    permissions: ANALYTICS_OPERATIONS,
    phase: 6,
    built: true,
  },
  {
    id: 'N-03',
    title: 'Supply & fleet',
    area: 'analytics',
    route: '/analytics/supply',
    permissions: ANALYTICS_OPERATIONS,
    phase: 6,
    built: true,
  },
  {
    id: 'N-04',
    title: 'Partner performance',
    area: 'analytics',
    route: '/analytics/partners',
    permissions: ANALYTICS_ALL,
    phase: 6,
    built: true,
  },
  {
    id: 'N-05',
    title: 'Channel & hospitals',
    area: 'analytics',
    route: '/analytics/channels',
    permissions: [p.configApprove],
    phase: 6,
    built: true,
  },
  {
    id: 'N-06',
    title: 'Finance analytics',
    area: 'analytics',
    route: '/analytics/finance',
    permissions: [p.financeRead],
    phase: 6,
    built: true,
  },
  {
    id: 'N-07',
    title: 'Quality',
    area: 'analytics',
    route: '/analytics/quality',
    permissions: ANALYTICS_OPERATIONS,
    phase: 6,
    built: true,
  },
  {
    id: 'N-08',
    title: 'Reports & exports',
    area: 'analytics',
    route: '/analytics/reports',
    permissions: ANALYTICS_ALL,
    phase: 6,
    built: true,
  },
];

export const APP_AREAS = [
  { area: 'admin', label: 'Admin & Compliance', home: 'A-01' },
  { area: 'finance', label: 'Finance & Settlement', home: 'F-01' },
  { area: 'analytics', label: 'Analytics', home: 'N-01' },
] as const;

export function screenById(id: string): ScreenDef | undefined {
  return SCREENS.find((s) => s.id === id);
}

/** True when the person holds any permission listed for the screen (or the screen needs none). */
export function canOpen(screen: ScreenDef, held: readonly string[]): boolean {
  return screen.permissions.length === 0 || screen.permissions.some((c) => held.includes(c));
}

const toPattern = (route: string): RegExp =>
  new RegExp(`^${route.replace(/\[[^\]]+\]/g, '[^/]+').replace(/\//g, '\\/')}$`);

/** Finds the screen for a browser path, for example /admin/partners/123 → A-02.2. */
export function screenForPath(pathname: string): ScreenDef | undefined {
  const clean = pathname.replace(/\/+$/, '') || '/';
  const matches = SCREENS.filter((s) => s.area !== 'auth' || s.id === 'AU-12').filter((s) =>
    toPattern(s.route).test(clean),
  );
  // Prefer the screen without dynamic segments when both match (static route wins).
  return matches.find((s) => !s.route.includes('[')) ?? matches[0];
}

/** The first screen a person can open: Admin, then Finance, then Analytics, then Security. */
export function landingPath(held: readonly string[]): string {
  for (const { home } of APP_AREAS) {
    const screen = screenById(home);
    if (screen && canOpen(screen, held)) return screen.route;
  }
  return '/account/security';
}

export function screensOfArea(area: AppArea): ScreenDef[] {
  return SCREENS.filter((s) => s.area === area && !s.id.endsWith('.2'));
}
