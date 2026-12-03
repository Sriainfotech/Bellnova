'use client';

import { AuthCard, AuthPage, Notice } from '@bellnova/ui';
import Link from 'next/link';

/** AU-04: the same answer for every number, so nobody can test which numbers belong to staff. */
export default function RecoverySentPage() {
  return (
    <AuthPage>
      <AuthCard brand="BELNOVA · Admin & Finance" title="Request sent">
        <div data-screen-id="AU-04">
          <Notice kind="success" role="status">
            If this number belongs to a staff account, a Super Admin will review your request and
            contact you.
          </Notice>
          <p>
            Once it is approved, sign in with your mobile number and set up your authenticator app
            again.
          </p>
          <p>
            <Link href="/login">Back to sign in</Link>
          </p>
        </div>
      </AuthCard>
    </AuthPage>
  );
}
