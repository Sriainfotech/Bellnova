'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';
import { LoginForm } from '@/auth/login-form';
import { useSession } from '@/auth/session-provider';
import { StandInBadge, StandInBanner, DEV_STANDINS_ENABLED } from '@/ui/stand-in';

function LoginScreen() {
  const { state, signedIn } = useSession();
  const router = useRouter();
  const params = useSearchParams();

  useEffect(() => {
    if (state.status === 'authenticated') router.replace('/');
  }, [state.status, router]);

  const notice =
    params.get('reason') === 'expired' ||
    (state.status === 'anonymous' && state.reason === 'expired')
      ? 'Your session ended. Please sign in again.'
      : undefined;

  return (
    <>
      <StandInBanner />
      <main className="auth-page">
        <div>
          <LoginForm onAuthenticated={signedIn} notice={notice} />
          {DEV_STANDINS_ENABLED ? (
            <p style={{ textAlign: 'center' }}>
              <StandInBadge>Dev sign-in code in use</StandInBadge>
            </p>
          ) : null}
        </div>
      </main>
    </>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginScreen />
    </Suspense>
  );
}
