'use client';

import { TaxFeesScreen } from '@/finance/tax-fees-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** F-03. */
export default function TaxFeesPage() {
  const screen = screenById('F-03')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <TaxFeesScreen />
    </ScreenGate>
  );
}
