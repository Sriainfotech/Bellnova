'use client';

import { PartnerDetailScreen } from '@/compliance/partner-detail-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** A-02.2: Partner organisation. */
export default function PartnerDetailPage() {
  const screen = screenById('A-02.2')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <PartnerDetailScreen />
    </ScreenGate>
  );
}
