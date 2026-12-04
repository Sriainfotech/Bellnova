'use client';

import { PaymentDetailScreen } from '@/finance/payment-detail-screen';
import { screenById } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** F-04.2. */
export default function PaymentDetailPage() {
  const screen = screenById('F-04.2')!;
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <PaymentDetailScreen />
    </ScreenGate>
  );
}
