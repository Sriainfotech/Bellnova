'use client';

import { RequirePermission } from '@/auth/guards';
import { PERMISSION } from '@/auth/permissions';

export default function Page() {
  return (
    <RequirePermission permission={PERMISSION.incidentsRead} title="Escalations and incidents">
      <h1>Escalations and incidents</h1>
      <div className="card">
        <p>Planned for slice M7d.</p>
      </div>
    </RequirePermission>
  );
}
