'use client';

import { InvoicesScreen } from '@/finance/invoices-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** F-05. */
export default function InvoicesPage() {
  const screen = screenById('F-05')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <InvoicesScreen />
    </ScreenGate>
  );
}
