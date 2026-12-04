'use client';

import { CrewScreen } from '@/compliance/crew-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** A-05: Driver and crew compliance. */
export default function CrewPage() {
  const screen = screenById('A-05')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <CrewScreen />
    </ScreenGate>
  );
}
