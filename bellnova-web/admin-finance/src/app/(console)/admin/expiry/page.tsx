'use client';

import { ExpiryScreen } from '@/operations/expiry-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** A-06: Expiry & renewals. */
export default function ExpiryPage() {
  const screen = screenById('A-06')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <ExpiryScreen />
    </ScreenGate>
  );
}
