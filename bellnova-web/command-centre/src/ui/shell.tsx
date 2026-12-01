'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { visibleNav } from '@/auth/permissions';
import { useSession } from '@/auth/session-provider';
import { StandInBanner } from './stand-in';

function isCurrent(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

export function Shell({ children }: { children: ReactNode }) {
  const { state, signOut } = useSession();
  const pathname = usePathname();
  const me = state.status === 'authenticated' ? state.me : null;
  const nav = visibleNav(me);

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <StandInBanner />
      <div className="shell">
        <nav className="shell-nav" aria-label="Main">
          <div className="brand">BELLNOVA</div>
          <ul>
            {nav.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={isCurrent(pathname, item.href) ? 'page' : undefined}
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <header className="shell-top">
          <strong>Command Centre</strong>
          <div className="shell-user">
            <span className="who">{me?.displayName ?? 'Signed in'}</span>
            <button className="btn btn-secondary" type="button" onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        </header>
        <main id="main" className="shell-main" tabIndex={-1}>
          {children}
        </main>
      </div>
    </>
  );
}
