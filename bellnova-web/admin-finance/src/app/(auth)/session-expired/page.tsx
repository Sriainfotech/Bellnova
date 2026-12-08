'use client';

import { AuthCard, Button } from '@bellnova/ui';
import { ConsoleAuthPage } from '@/auth/auth-frame';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { safeReturnPath } from '@/auth/permissions';

/** AU-11: after the idle limit. Signing in again returns the person to the screen they were on. */
export default function SessionExpiredPage() {
  const router = useRouter();
  const [returnTo] = useState<string | null>(() => {
    try {
      return safeReturnPath(sessionStorage.getItem('bn-return-to'));
    } catch {
      return null;
    }
  });

  return (
    <ConsoleAuthPage>
      <AuthCard brand="BELNOVA · Admin & Finance" title="Your session expired">
        <div data-screen-id="AU-11">
          <p>
            You were signed out after a period without activity, to protect the console.
            {returnTo ? ' Sign in again to return to where you were.' : ''}
          </p>
          <Button
            onClick={() =>
              router.push(returnTo ? `/login?returnTo=${encodeURIComponent(returnTo)}` : '/login')
            }
          >
            Sign in again
          </Button>
        </div>
      </AuthCard>
    </ConsoleAuthPage>
  );
}
