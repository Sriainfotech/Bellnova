'use client';

import { HospitalDetailScreen } from '@/operations/hospital-detail-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** A-03.2: Hospital organisation. */
export default function HospitalDetailPage() {
  const screen = screenById('A-03.2')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <HospitalDetailScreen />
    </ScreenGate>
  );
}
