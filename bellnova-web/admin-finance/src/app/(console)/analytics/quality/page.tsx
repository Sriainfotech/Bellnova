'use client';

import { QualityScreen } from '@/analytics/views';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';
import { Suspense } from 'react';

/** N-07. The filters live in the address, so the screen needs a Suspense boundary for next build. */
export default function QualityPage() {
  const screen = screenById('N-07')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <Suspense fallback={<p role="status">Loading…</p>}>
        <QualityScreen />
      </Suspense>
    </ScreenGate>
  );
}
