'use client';

import { DataTable, StatusBadge } from '@bellnova/ui';
import Link from 'next/link';
import { heldPermissions } from '@/auth/permissions';
import { useSession } from '@/auth/session-provider';
import { APP_AREAS, canOpen, screenById, screensOfArea } from '@/screens/registry';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';

/** S-03: every screen in the console, who can open it, and which phase builds it. */
export default function ScreenMapPage() {
  const screen = screenById('S-03')!;
  const { state } = useSession();
  const held = state.status === 'authenticated' ? heldPermissions(state.me) : [];

  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <p>Screens you can open are links. The rest show who can open them.</p>
      {APP_AREAS.map(({ area, label }) => (
        <section key={area} aria-labelledby={`map-${area}`}>
          <h2 id={`map-${area}`}>{label}</h2>
          <DataTable caption={`${label} screens`}>
            <thead>
              <tr>
                <th scope="col">ID</th>
                <th scope="col">Screen</th>
                <th scope="col">Needs</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {screensOfArea(area).map((s) => (
                <tr key={s.id}>
                  <td>{s.id}</td>
                  <th scope="row">
                    {canOpen(s, held) && s.built ? <Link href={s.route}>{s.title}</Link> : s.title}
                  </th>
                  <td>
                    {s.permissions.length === 0 ? 'Anyone signed in' : s.permissions.join(', ')}
                  </td>
                  <td>
                    {s.built ? (
                      <StatusBadge tone="success">Available</StatusBadge>
                    ) : (
                      <StatusBadge tone="neutral">Phase {s.phase}</StatusBadge>
                    )}
                    {!canOpen(s, held) ? ' · not in your role' : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </section>
      ))}
    </ScreenGate>
  );
}
