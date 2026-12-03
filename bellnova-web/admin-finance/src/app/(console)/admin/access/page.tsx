'use client';

import { AccessScreen } from '@/access/access-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** A-08: Users & access. */
export default function UsersAndAccessPage() {
  const screen = screenById('A-08')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <AccessScreen />
    </ScreenGate>
  );
}
