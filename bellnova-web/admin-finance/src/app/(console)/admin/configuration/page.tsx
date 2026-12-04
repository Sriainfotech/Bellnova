'use client';

import { ConfigurationScreen } from '@/operations/configuration-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** A-09: Master configuration. */
export default function ConfigurationPage() {
  const screen = screenById('A-09')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <ConfigurationScreen />
    </ScreenGate>
  );
}
