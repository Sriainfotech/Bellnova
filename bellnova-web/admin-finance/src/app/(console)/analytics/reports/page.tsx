'use client';

import { AnalyticsReportsScreen } from '@/analytics/reports-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';
import { Suspense } from 'react';

/** N-08. The filters live in the address, so the screen needs a Suspense boundary for next build. */
export default function AnalyticsReportsPage() {
  const screen = screenById('N-08')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <Suspense fallback={<p role="status">Loading…</p>}>
        <AnalyticsReportsScreen />
      </Suspense>
    </ScreenGate>
  );
}
