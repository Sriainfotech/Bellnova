'use client';

import { ReportsScreen } from '@/finance/reports-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** F-09. */
export default function ReportsPage() {
  const screen = screenById('F-09')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <ReportsScreen />
    </ScreenGate>
  );
}
