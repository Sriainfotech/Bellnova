'use client';

import { Button, Notice } from '@bellnova/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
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

type EnvironmentInfo = components['schemas']['EnvironmentInfo'];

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
      {mocks.length ? ` · MOCK: ${mocks.join(', ')}` : ''}
    </span>
  );
}

function areaOf(pathname: string): AppArea | null {
  const screen = screenForPath(pathname);
  return screen &&
    (screen.area === 'admin' || screen.area === 'finance' || screen.area === 'analytics')
    ? screen.area
    : null;
}

/** The console frame: app switcher, module rail, environment badge and user menu (prototype vShell). */
export function Shell({ children }: { children: ReactNode }) {
  const { state, signOut, api } = useSession();
  const pathname = usePathname();
  const [env, setEnv] = useState<EnvironmentInfo | null>(null);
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

  useIdleSignout(env?.idleTimeoutMinutes ?? null, () => void signOut('idle'));

  const railScreens = screensOfArea(current);

  return (
    <div className="admin-shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="admin-top">
        <span className="admin-brand">BELNOVA</span>
        <nav className="app-switch" aria-label="Apps">
          {APP_AREAS.map((a) => {
            const home = screenById(a.home);
            const allowed = !!home && canOpen(home, held);
            return allowed ? (
              <Link
                key={a.area}
                href={home.route}
                aria-current={current === a.area ? 'page' : undefined}
              >
                {a.label}
              </Link>
            ) : (
              <span key={a.area} aria-disabled="true" title="Not available for your role">
                {a.label}
              </span>
            );
          })}
        </nav>
        <span className="admin-spacer" />
        <EnvironmentBadge env={env} />
        <Link href="/screen-map">Screen map</Link>
        <Link href="/account/security">{me?.displayName ?? 'Profile & security'}</Link>
        <Button variant="secondary" className="btn-sm" onClick={() => void signOut()}>
          Sign out
        </Button>
      </header>
      <nav className="admin-rail" aria-label="Modules">
        <h2>{APP_AREAS.find((a) => a.area === current)?.label}</h2>
        <ul>
          {railScreens.map((s) => {
            const allowed = canOpen(s, held);
            return (
              <li key={s.id}>
                <Link
                  href={s.route}
                  className={allowed ? undefined : 'locked'}
                  aria-current={pathname === s.route ? 'page' : undefined}
                  title={allowed ? undefined : 'Not included in your role'}
                >
                  <span>{s.title}</span>
                  {allowed ? null : <span aria-label="locked">🔒</span>}
                </Link>
              </li>
            );
          })}
        </ul>
        {env && !env.mfaEnforced ? (
          <Notice kind="warning">Two-step verification is not enforced in this environment.</Notice>
        ) : null}
      </nav>
      <main id="main" className="admin-main">
        {children}
      </main>
    </div>
  );
}
