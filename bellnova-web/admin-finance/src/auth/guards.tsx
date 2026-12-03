'use client';

import { AuthPage } from '@bellnova/ui';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { useSession } from './session-provider';

/**
 * Keeps signed-out people out of the console, and sends a person who has not confirmed their name yet
 * to AU-07. This is a convenience: the backend refuses every call the person may not make.
 */
export function ConsoleGuard({ children }: { children: ReactNode }) {
  const { state } = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (state.status === 'anonymous' && (state.reason === 'idle' || state.reason === 'expired')) {
      // AU-11: leaving after idle time or an expired session. Remember the page so signing in again
      // returns to it.
      try {
        sessionStorage.setItem('bn-return-to', pathname);
      } catch {
        /* storage can be blocked; the person lands on the home screen next time */
      }
      router.replace('/session-expired');
    } else if (state.status === 'anonymous') {
      const query = new URLSearchParams();
      if (pathname && pathname !== '/') query.set('returnTo', pathname);
      if (state.reason === 'expired') query.set('reason', 'expired');
      const text = query.toString();
      router.replace(text ? `/login?${text}` : '/login');
    } else if (state.status === 'authenticated' && !state.me.displayName) {
      router.replace('/welcome');
    }
  }, [state, router, pathname]);

  if (state.status !== 'authenticated' || !state.me.displayName) {
    return (
      <AuthPage>
        <p role="status" aria-live="polite">
          Loading…
        </p>
      </AuthPage>
    );
  }
  return <>{children}</>;
}
