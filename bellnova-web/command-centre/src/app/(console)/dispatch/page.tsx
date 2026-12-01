'use client';

import { RequirePermission } from '@/auth/guards';
import { PERMISSION } from '@/auth/permissions';

export default function Page() {
  return (
    <RequirePermission permission={PERMISSION.dispatchRead} title="Dispatch console">
      <h1>Dispatch console</h1>
      <div className="card">
        <p>Planned for slice M7c.</p>
      </div>
    </RequirePermission>
  );
}
