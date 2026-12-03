'use client';

import { PolicyScreen } from '@/compliance/policy-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** A-07: Compliance policy. */
export default function PolicyPage() {
  const screen = screenById('A-07')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <PolicyScreen />
    </ScreenGate>
  );
}
