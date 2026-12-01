'use client';

import { RequirePermission } from '@/auth/guards';
import { PERMISSION } from '@/auth/permissions';

export default function Page() {
  return (
    <RequirePermission permission={PERMISSION.auditRead} title="Supervisor audit view">
      <h1>Supervisor audit view</h1>
      <div className="card">
        <p>Planned for slice M7e.</p>
      </div>
    </RequirePermission>
  );
}
