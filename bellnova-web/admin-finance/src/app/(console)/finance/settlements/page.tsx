'use client';

import { SettlementsScreen } from '@/finance/settlements-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** F-07. */
export default function SettlementsPage() {
  const screen = screenById('F-07')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <SettlementsScreen />
    </ScreenGate>
  );
}
