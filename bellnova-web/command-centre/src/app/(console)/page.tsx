'use client';

import { RequirePermission } from '@/auth/guards';
import { PERMISSION } from '@/auth/permissions';
import { useSession } from '@/auth/session-provider';

export default function LiveOperationsPage() {
  const { state } = useSession();
  const name = state.status === 'authenticated' ? state.me.displayName : null;
  return (
    <RequirePermission permission={PERMISSION.dispatchRead} title="Live operations">
      <h1>Live operations</h1>
      <div className="card">
        <p>
          Welcome{name ? `, ${name}` : ''}. The live queue, KPIs and booking timeline arrive in the
          next slice (M7b).
        </p>
      </div>
    </RequirePermission>
  );
}
