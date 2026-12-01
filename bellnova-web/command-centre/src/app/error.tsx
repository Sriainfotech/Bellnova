'use client';

import { AuthCard, AuthPage, Button } from '@bellnova/ui';
import { useEffect } from 'react';
import { captureException } from '@/observability/error-tracker';

/** Shown when a screen crashes. The error is reported through the tracker adapter, never shown raw. */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    captureException(error, { source: 'error-boundary', digest: error.digest });
  }, [error]);

  return (
    <AuthPage>
      <AuthCard brand="BELLNOVA · Command Centre" title="Something went wrong">
        <p>This screen could not be shown. The problem has been reported. Please try again.</p>
        <Button onClick={reset}>Try again</Button>
      </AuthCard>
    </AuthPage>
  );
}
