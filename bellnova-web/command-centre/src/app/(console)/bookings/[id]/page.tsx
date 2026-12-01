'use client';

import { useParams } from 'next/navigation';
import { RequirePermission } from '@/auth/guards';
import { PERMISSION } from '@/auth/permissions';
import { BookingDetail } from '@/ops/booking-detail';

export default function BookingPage() {
  const params = useParams<{ id: string }>();
  return (
    <RequirePermission permission={PERMISSION.dispatchRead} title="Booking">
      <BookingDetail bookingId={params.id} />
    </RequirePermission>
  );
}
