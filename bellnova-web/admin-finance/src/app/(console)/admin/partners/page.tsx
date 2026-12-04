'use client';

import { PartnersScreen } from '@/compliance/partners-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** A-02: Partner organisations. */
export default function PartnersPage() {
  const screen = screenById('A-02')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <PartnersScreen />
    </ScreenGate>
  );
}
