'use client';

import { VehiclesScreen } from '@/compliance/vehicles-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** A-04: Vehicle compliance. */
export default function VehiclesPage() {
  const screen = screenById('A-04')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <VehiclesScreen />
    </ScreenGate>
  );
}
