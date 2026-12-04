'use client';

import { CrewDetailScreen } from '@/compliance/crew-detail-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** A-05.2: Crew member. */
export default function CrewDetailPage() {
  const screen = screenById('A-05.2')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <CrewDetailScreen />
    </ScreenGate>
  );
}
