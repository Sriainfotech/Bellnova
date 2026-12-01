'use client';

import { useParams } from 'next/navigation';
import { RequirePermission } from '@/auth/guards';
import { PERMISSION } from '@/auth/permissions';
import { DispatchConsole } from '@/dispatch/dispatch-console';

export default function DispatchBookingPage() {
  const params = useParams<{ id: string }>();
  return (
    <RequirePermission permission={PERMISSION.dispatchRead} title="Dispatch console">
      <DispatchConsole bookingId={params.id} />
    </RequirePermission>
  );
}
