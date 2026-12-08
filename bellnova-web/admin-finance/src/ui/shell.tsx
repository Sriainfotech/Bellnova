'use client';

import { Button, Icon, Notice, ThemeToggle } from '@bellnova/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { heldPermissions } from '@/auth/permissions';
import { useSession } from '@/auth/session-provider';
import { useIdleSignout } from '@/auth/use-idle-signout';
import {
  APP_AREAS,
  canOpen,
  screenById,
  screenForPath,
  screensOfArea,
  type AppArea,
} from '@/screens/registry';
import { AREA_ICONS, groupScreens, initialsOf, SCREEN_ICONS } from './nav';

type EnvironmentInfo = components['schemas']['EnvironmentInfo'];

const COLLAPSED_KEY = 'bn.sidebar.collapsed';

/* The collapsed state lives in localStorage (an external store), so every tab and page agrees on it. */
const collapseListeners = new Set<() => void>();
function subscribeCollapsed(onChange: () => void): () => void {
  collapseListeners.add(onChange);
  window.addEventListener('storage', onChange);
  return () => {
    collapseListeners.delete(onChange);
    window.removeEventListener('storage', onChange);
  };
}
function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}
function writeCollapsed(value: boolean): void {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, String(value));
  } catch {
    /* storage unavailable: the change lasts for this page only */
  }
  collapseListeners.forEach((l) => l());
}

/** Which adapters are mocks, shown on every screen so a mock is never mistaken for a live provider. */
export function EnvironmentBadge({ env }: { env: EnvironmentInfo | null }) {
  if (!env) return null;
  const mocks = Object.entries(env.adapters)
    .filter(([, mode]) => mode === 'mock')
    .map(([name]) => name);
  const live = mocks.length === 0;
  return (
    <span
      className={live ? 'env-badge env-live' : 'env-badge'}
      title={mocks.length ? `Mock adapters: ${mocks.join(', ')}` : 'No mock adapters'}
      data-testid="environment-badge"
    >
      {env.tier.toUpperCase()}
      {mocks.length ? ` · MOCK (${mocks.length})` : ''}
      <span className="visually-hidden">{mocks.length ? `: ${mocks.join(', ')}` : ''}</span>
    </span>
  );
}

/** The same facts as the header badge, spelled out where there is room: which services are stand-ins. */
export function EnvironmentDetails({ env }: { env: EnvironmentInfo | null }) {
  if (!env) return null;
  const mocks = Object.entries(env.adapters).filter(([, mode]) => mode === 'mock');
  if (mocks.length === 0) return null;
  return (
    <details className="env-details">
      <summary>Stand-in services ({mocks.length})</summary>
      <p>These are labelled mocks in this environment: nothing real is sent or charged.</p>
      <ul>
        {mocks.map(([name]) => (
          <li key={name}>{name}</li>
        ))}
      </ul>
    </details>
  );
}

function areaOf(pathname: string): AppArea | null {
  const screen = screenForPath(pathname);
  return screen &&
    (screen.area === 'admin' || screen.area === 'finance' || screen.area === 'analytics')
    ? screen.area
    : null;
}

/** BELNOVA mark: a simple cross-in-a-route glyph drawn with the text colour. */
export function BrandMark() {
  return (
    <span className="admin-brand-mark" aria-hidden="true">
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      >
        <path d="M12 5v14M5 12h14" />
        <circle cx="12" cy="12" r="9.5" strokeWidth="1.4" opacity="0.6" />
      </svg>
    </span>
  );
}

/** The console frame: header (brand, app switcher, environment, account), grouped module sidebar, main area. */
export function Shell({ children }: { children: ReactNode }) {
  const { state, signOut, api } = useSession();
  const pathname = usePathname();
  const [env, setEnv] = useState<EnvironmentInfo | null>(null);
  const collapsed = useSyncExternalStore(subscribeCollapsed, readCollapsed, () => false);
  // The mobile menu is open for the page it was opened on, so moving to another page closes it.
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  const drawerOpen = drawerPath === pathname;
  const setDrawerOpen = useCallback(
    (open: boolean) => setDrawerPath(open ? pathname : null),
    [pathname],
  );
  const me = state.status === 'authenticated' ? state.me : null;
  const held = heldPermissions(me);
  const current = areaOf(pathname) ?? 'admin';

  useEffect(() => {
    let cancelled = false;
    api
      .GET('/api/v1/meta/environment')
      .then((r) => {
        if (!cancelled) setEnv(unwrap(r));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api]);

  const toggleCollapsed = useCallback(() => writeCollapsed(!readCollapsed()), []);

  // Escape closes the mobile menu.
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen, setDrawerOpen]);

  useIdleSignout(env?.idleTimeoutMinutes ?? null, () => void signOut('idle'));

  const railScreens = screensOfArea(current);
  const groups = groupScreens(current, railScreens);
  const anyLocked = railScreens.some((s) => !canOpen(s, held));
  const areaLabel = APP_AREAS.find((a) => a.area === current)?.label;

  return (
    <div
      className="admin-shell"
      data-collapsed={collapsed ? 'true' : undefined}
      data-drawer={drawerOpen ? 'open' : undefined}
    >
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="admin-top">
        <Button
          variant="ghost"
          iconOnly
          className="admin-menu-button"
          aria-expanded={drawerOpen}
          aria-controls="admin-rail"
          aria-label={drawerOpen ? 'Close menu' : 'Open menu'}
          onClick={() => setDrawerOpen(!drawerOpen)}
        >
          <Icon name={drawerOpen ? 'close' : 'menu'} size={20} />
        </Button>
        <Link href="/" className="admin-brand">
          <BrandMark />
          <span className="admin-brand-name">
            <strong>BELNOVA</strong>
            <span>Operations console</span>
          </span>
        </Link>
        <nav className="app-switch" aria-label="Apps">
          {APP_AREAS.map((a) => {
            const home = screenById(a.home);
            const allowed = !!home && canOpen(home, held);
            const icon = AREA_ICONS[a.area];
            return allowed ? (
              <Link
                key={a.area}
                href={home.route}
                aria-current={current === a.area ? 'page' : undefined}
              >
                {icon ? <Icon name={icon} size={16} /> : null}
                {a.label}
              </Link>
            ) : (
              <span key={a.area} aria-disabled="true" title="Not available for your role">
                {icon ? <Icon name={icon} size={16} /> : null}
                {a.label}
              </span>
            );
          })}
        </nav>
        <span className="admin-spacer" />
        <EnvironmentBadge env={env} />
        <ThemeToggle />
        <div className="admin-top-links">
          <Link href="/screen-map" className="admin-top-link">
            <Icon name="map" size={16} />
            <span className="admin-top-link-text">Screen map</span>
          </Link>
          <Link href="/account/security" className="admin-user">
            <span className="admin-avatar" aria-hidden="true">
              {initialsOf(me?.displayName)}
            </span>
            <span className="admin-user-name">{me?.displayName ?? 'Profile & security'}</span>
          </Link>
          <Button variant="ghost" size="sm" onClick={() => void signOut()}>
            <Icon name="logout" size={16} />
            Sign out
          </Button>
        </div>
      </header>
      {drawerOpen ? (
        <button
          type="button"
          className="admin-scrim"
          aria-label="Close menu"
          tabIndex={-1}
          onClick={() => setDrawerOpen(false)}
        />
      ) : null}
      <nav className="admin-rail" id="admin-rail" aria-label="Modules">
        <h2>{areaLabel}</h2>
        {groups.map((group) => (
          <div className="rail-group" key={group.label || 'all'}>
            {group.label ? <span className="rail-group-label">{group.label}</span> : null}
            <ul>
              {group.screens.map((s) => {
                const allowed = canOpen(s, held);
                const icon = SCREEN_ICONS[s.id] ?? 'file';
                return (
                  <li key={s.id}>
                    <Link
                      href={s.route}
                      className={allowed ? undefined : 'locked'}
                      aria-current={pathname === s.route ? 'page' : undefined}
                      title={
                        allowed
                          ? collapsed
                            ? s.title
                            : undefined
                          : `${s.title}: not included in your role`
                      }
                    >
                      <Icon name={icon} />
                      <span className="rail-label">{s.title}</span>
                      {allowed ? null : (
                        <span className="rail-lock">
                          <Icon name="lock" size={14} />
                          <span className="visually-hidden">locked</span>
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {anyLocked ? (
          <p className="rail-legend">
            <Icon name="lock" size={14} />
            <span>
              Locked pages are not part of your role. Open one to ask a Super Admin for access.
            </span>
          </p>
        ) : null}
        <div className="rail-footer">
          <EnvironmentDetails env={env} />
          {env && !env.mfaEnforced ? (
            <Notice kind="warning">
              Two-step verification is not enforced in this environment.
            </Notice>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            className="rail-collapse"
            onClick={toggleCollapsed}
            aria-label={collapsed ? 'Expand menu' : 'Collapse menu'}
          >
            <Icon name={collapsed ? 'chevronsRight' : 'chevronsLeft'} size={16} />
            {collapsed ? null : <span>Collapse</span>}
          </Button>
        </div>
      </nav>
      <main id="main" className="admin-main">
        {children}
      </main>
    </div>
  );
}
