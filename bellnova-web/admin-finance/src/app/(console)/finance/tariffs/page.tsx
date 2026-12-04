'use client';

import { TariffsScreen } from '@/finance/tariffs-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** F-02. */
export default function TariffsPage() {
  const screen = screenById('F-02')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <TariffsScreen />
    </ScreenGate>
  );
}
