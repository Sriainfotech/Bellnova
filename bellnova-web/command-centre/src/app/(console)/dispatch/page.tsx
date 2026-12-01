'use client';

import { RequirePermission } from '@/auth/guards';
import { PERMISSION } from '@/auth/permissions';
import { DispatchList } from '@/dispatch/dispatch-list';

export default function DispatchPage() {
  return (
    <RequirePermission permission={PERMISSION.dispatchRead} title="Dispatch console">
      <h1>Dispatch console</h1>
      <p>Choose a booking to see which ambulances the backend would offer it to, and why.</p>
      <DispatchList />
    </RequirePermission>
  );
}
