'use client';

import { Notice } from '@bellnova/ui';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { heldPermissions } from '@/auth/permissions';
import { useSession } from '@/auth/session-provider';
import { landingPath, screenForPath } from '@/screens/registry';
import { ComingSoon } from '@/ui/screen-frame';

/**
 * Every console address that has no screen of its own yet: the home page sends people to their own
 * area, known screen addresses show their labelled placeholder (Phase 2 to 6), anything else is "not found".
 */
export default function ScreenPage() {
  const pathname = usePathname();
  const router = useRouter();
  const { state } = useSession();
  const me = state.status === 'authenticated' ? state.me : null;
  const isHome = pathname === '/';

  useEffect(() => {
    if (isHome && me) router.replace(landingPath(heldPermissions(me)));
  }, [isHome, me, router]);

  if (isHome) {
    return (
      <p role="status" aria-live="polite">
        Opening your dashboard…
      </p>
    );
  }
  const screen = screenForPath(pathname);
  if (!screen) {
    return (
      <>
        <h1>Page not found</h1>
        <Notice kind="warning">
          There is no screen at this address. Use the Screen map to find one.
        </Notice>
      </>
    );
  }
  return <ComingSoon screen={screen} />;
}
