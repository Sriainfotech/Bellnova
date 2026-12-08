'use client';

import { OperationsScreen } from '@/analytics/views';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';
import { Suspense } from 'react';

/** N-02. The filters live in the address, so the screen needs a Suspense boundary for next build. */
export default function OperationsPage() {
  const screen = screenById('N-02')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <Suspense fallback={<p role="status">Loading…</p>}>
        <OperationsScreen />
      </Suspense>
    </ScreenGate>
  );
}
