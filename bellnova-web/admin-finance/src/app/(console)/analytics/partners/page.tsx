'use client';

import { PartnersScreen } from '@/analytics/views';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';
import { Suspense } from 'react';

/** N-04. The filters live in the address, so the screen needs a Suspense boundary for next build. */
export default function PartnersPage() {
  const screen = screenById('N-04')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <Suspense fallback={<p role="status">Loading…</p>}>
        <PartnersScreen />
      </Suspense>
    </ScreenGate>
  );
}
