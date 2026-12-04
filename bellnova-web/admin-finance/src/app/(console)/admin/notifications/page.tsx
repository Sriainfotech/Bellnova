'use client';

import { NotificationsScreen } from '@/operations/notifications-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** A-11: Notification templates. */
export default function NotificationsPage() {
  const screen = screenById('A-11')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <NotificationsScreen />
    </ScreenGate>
  );
}
