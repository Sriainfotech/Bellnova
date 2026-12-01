'use client';

import { AuthCard, AuthPage, Button, Notice } from '@bellnova/ui';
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
      <AuthPage>
        <p role="status" aria-live="polite">
          Loading…
        </p>
      </AuthPage>
    );
  }

  if (!canUseConsole(state.me)) {
    return (
      <AuthPage>
        <AuthCard brand="BELLNOVA · Command Centre" title="No access to the Command Centre">
          <p>
            You are signed in, but your account has no Command Centre role. Ask an administrator to
            add you, then sign in again.
          </p>
          <Button onClick={() => void signOut()}>Sign out</Button>
        </AuthCard>
      </AuthPage>
    );
  }

  return <>{children}</>;
}

/** Wraps one screen that needs a specific permission. */
export function RequirePermission({
  permission,
  title,
  children,
}: {
  permission: string;
  /** The screen name, shown as the page heading even when access is refused. */
  title: string;
  children: ReactNode;
}) {
  const { can } = useSession();
  if (!can(permission)) {
    return (
      <>
        <h1>{title}</h1>
        <Notice kind="warning" role="alert">
          <strong>Not permitted.</strong> Your role does not include this screen.
        </Notice>
      </>
    );
  }
  return <>{children}</>;
}
