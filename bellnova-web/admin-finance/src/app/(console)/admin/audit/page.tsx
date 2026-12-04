'use client';

import { AuditScreen } from '@/operations/audit-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** A-10: Quality & audit. */
export default function AuditPage() {
  const screen = screenById('A-10')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <AuditScreen />
    </ScreenGate>
  );
}
