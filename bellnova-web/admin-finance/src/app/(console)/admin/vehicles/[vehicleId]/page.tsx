'use client';

import { VehicleDetailScreen } from '@/compliance/vehicle-detail-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** A-04.2: Vehicle. */
export default function VehicleDetailPage() {
  const screen = screenById('A-04.2')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <VehicleDetailScreen />
    </ScreenGate>
  );
}
