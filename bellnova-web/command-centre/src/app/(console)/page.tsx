'use client';

import { RequirePermission } from '@/auth/guards';
import { PERMISSION } from '@/auth/permissions';
import { LiveOperations } from '@/ops/live-operations';

export default function LiveOperationsPage() {
  return (
    <RequirePermission permission={PERMISSION.dispatchRead} title="Live operations">
      <h1>Live operations</h1>
      <LiveOperations />
    </RequirePermission>
  );
}
