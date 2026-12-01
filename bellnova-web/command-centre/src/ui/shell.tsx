'use client';

import { AppShell, type ShellLinkProps } from '@bellnova/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { visibleNav } from '@/auth/permissions';
import { useSession } from '@/auth/session-provider';
import { EnvironmentBanner } from './stand-in';

function isCurrent(pathname: string, href: string): boolean {
  // A booking opened from the queue still belongs to Live operations.
  if (href === '/') return pathname === '/' || pathname.startsWith('/bookings/');
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NextLink({ href, children, ...rest }: ShellLinkProps) {
  return (
    <Link href={href} {...rest}>
      {children}
    </Link>
  );
}

/** The Command Centre frame: navigation comes from the backend-granted permissions. */
export function Shell({ children }: { children: ReactNode }) {
  const { state, signOut } = useSession();
  const pathname = usePathname();
  const me = state.status === 'authenticated' ? state.me : null;
  const nav = visibleNav(me).map((item) => ({
    href: item.href,
    label: item.label,
    current: isCurrent(pathname, item.href),
  }));

  return (
    <AppShell
      brand="BELLNOVA"
      title="Command Centre"
      nav={nav}
      linkComponent={NextLink}
      userLabel={me?.displayName ?? 'Signed in'}
      onSignOut={() => void signOut()}
      banner={<EnvironmentBanner />}
    >
      {children}
    </AppShell>
  );
}
