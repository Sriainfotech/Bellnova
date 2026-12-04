'use client';

import { Suspense } from 'react';
import { LedgerScreen } from '@/finance/ledger-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** F-06: Ledger. The screen reads ?bookingId=, so it sits inside Suspense. */
export default function LedgerPage() {
  const screen = screenById('F-06')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <Suspense fallback={<p role="status">Loading the ledger…</p>}>
        <LedgerScreen />
      </Suspense>
    </ScreenGate>
  );
}
