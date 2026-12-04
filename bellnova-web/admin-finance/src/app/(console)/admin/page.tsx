'use client';

import { DashboardScreen } from '@/compliance/dashboard-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** A-01: Dashboard. */
export default function DashboardPage() {
  const screen = screenById('A-01')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <DashboardScreen />
    </ScreenGate>
  );
}
