'use client';

import { FinanceDashboardScreen } from '@/finance/dashboard-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** F-01. */
export default function FinanceDashboardPage() {
  const screen = screenById('F-01')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <FinanceDashboardScreen />
    </ScreenGate>
  );
}
