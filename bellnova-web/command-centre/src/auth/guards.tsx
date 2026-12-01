'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { canUseConsole } from './permissions';
import { useSession } from './session-provider';

/**
 * Keeps signed-out people out of the console and explains to signed-in people who hold no console
 * permission why they see nothing. This is a convenience: the backend refuses every call that the
 * person is not allowed to make, whatever the screen shows.
 */
export function ConsoleGuard({ children }: { children: ReactNode }) {
  const { state, signOut } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (state.status === 'anonymous') {
      router.replace(state.reason === 'expired' ? '/login?reason=expired' : '/login');
    }
  }, [state, router]);

  if (state.status !== 'authenticated') {
    return (
      <div className="auth-page" role="status" aria-live="polite">
        Loading…
      </div>
    );
  }

  if (!canUseConsole(state.me)) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <h1>No access to the Command Centre</h1>
          <p>
            You are signed in, but your account has no Command Centre role. Ask an administrator to
            add you, then sign in again.
          </p>
          <button className="btn" type="button" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

/** Wraps one screen that needs a specific permission. */
export function RequirePermission({
  permission,
  children,
}: {
  permission: string;
  children: ReactNode;
}) {
  const { can } = useSession();
  if (!can(permission)) {
    return (
      <div className="notice notice-warning" role="alert">
        <strong>Not permitted.</strong> Your role does not include this screen.
      </div>
    );
  }
  return <>{children}</>;
}
