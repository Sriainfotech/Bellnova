'use client';

import { AuthPage, StandInBadge, ThemeToggle } from '@bellnova/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';
import { LoginForm } from '@/auth/login-form';
import { useSession } from '@/auth/session-provider';
import { DEV_STANDINS_ENABLED, EnvironmentBanner } from '@/ui/stand-in';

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
      <EnvironmentBanner />
      <AuthPage toolbar={<ThemeToggle />}>
        <LoginForm onAuthenticated={signedIn} notice={notice} />
        {DEV_STANDINS_ENABLED ? (
          <p style={{ textAlign: 'center' }}>
            <StandInBadge>Dev sign-in code in use</StandInBadge>
          </p>
        ) : null}
      </AuthPage>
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
