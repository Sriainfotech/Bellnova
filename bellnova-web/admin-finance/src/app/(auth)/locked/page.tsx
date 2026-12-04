'use client';

import { AuthCard, AuthPage } from '@bellnova/ui';
import Link from 'next/link';

/** AU-10: too many wrong codes. The backend decides the lock; this screen only explains it. */
export default function LockedPage() {
  return (
    <AuthPage>
      <AuthCard brand="BELNOVA · Admin & Finance" title="Account locked">
        <div data-screen-id="AU-10">
          <p>
            There were too many wrong codes, so sign-in is paused. Wait a few minutes and sign in
            again, or ask a Super Admin to reset your two-step verification.
          </p>
          <p>
            <Link href="/login">Back to sign in</Link> ·{' '}
            <Link href="/recovery">Can’t sign in?</Link>
          </p>
        </div>
      </AuthCard>
    </AuthPage>
  );
}
