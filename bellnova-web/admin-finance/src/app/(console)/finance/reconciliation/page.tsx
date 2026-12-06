'use client';

import { ReconciliationScreen } from '@/finance/reconciliation-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** F-08. */
export default function ReconciliationPage() {
  const screen = screenById('F-08')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <ReconciliationScreen />
    </ScreenGate>
  );
}
