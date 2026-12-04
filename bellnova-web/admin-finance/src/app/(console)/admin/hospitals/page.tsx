'use client';

import { HospitalsScreen } from '@/operations/hospitals-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** A-03: Hospital organisations. */
export default function HospitalsPage() {
  const screen = screenById('A-03')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <HospitalsScreen />
    </ScreenGate>
  );
}
