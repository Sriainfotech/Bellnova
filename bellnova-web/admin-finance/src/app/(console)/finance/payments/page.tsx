'use client';

import { PaymentsScreen } from '@/finance/payments-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** F-04. */
export default function PaymentsPage() {
  const screen = screenById('F-04')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <PaymentsScreen />
    </ScreenGate>
  );
}
