'use client';

import { Button, DataTable, DescriptionList, Notice, StatusBadge, TextField } from '@bellnova/ui';
import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { unwrap } from '@/api/errors';
import { useSession } from '@/auth/session-provider';
import { screenById } from '@/screens/registry';
import { ErrorNotice } from '@/ui/error-notice';
import { ScreenGate, ScreenHeader } from '@/ui/screen-frame';
import { useResource } from '@/ui/use-resource';

type SessionRow = {
  id: string;
  deviceName: string | null;
  lastUsedAt: string;
  current: boolean;
};

/** S-01: my profile, two-step status, backup codes and sign-out. */
export default function ProfileSecurityPage() {
  const screen = screenById('S-01')!;
  const { state, api, reloadMe, signOut } = useSession();
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const me = state.status === 'authenticated' ? state.me : null;
  const fetchSessions = useCallback(
    async () => unwrap(await api.GET('/api/v1/auth/sessions')) as SessionRow[],
    [api],
  );
  const { data: sessions, error: sessionsError, reload } = useResource(fetchSessions);

  async function endSession(id: string) {
    setError(null);
    try {
      unwrap(
        await api.DELETE('/api/v1/auth/sessions/{sessionId}', {
          params: { path: { sessionId: id } },
        }),
      );
      reload();
    } catch (e) {
      setError(e);
    }
  }

  async function regenerate(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = unwrap(
        await api.POST('/api/v1/auth/mfa/backup-codes', { body: { code: code.trim() } }),
      );
      setCodes(result.backupCodes);
      setCode('');
      await reloadMe();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      {me ? (
        <>
          <h2>Profile</h2>
          <DescriptionList
            items={[
              { term: 'Name', description: me.displayName ?? 'Not set' },
              { term: 'Mobile', description: me.phone },
              {
                term: 'Roles',
                description:
                  me.memberships
                    .filter((m) => m.organizationType === 'PLATFORM')
                    .flatMap((m) => m.roles)
                    .join(', ') || '—',
              },
            ]}
          />
          <h2>Two-step verification</h2>
          <p>
            <StatusBadge tone={me.mfa.enrolled ? 'success' : 'warning'}>
              {me.mfa.enrolled
                ? 'Enabled'
                : me.mfa.resetRequired
                  ? 'Reset: set up again'
                  : 'Not set up'}
            </StatusBadge>{' '}
            {me.mfa.enrolled ? `${me.mfa.backupCodesRemaining} backup codes left` : ''}
          </p>
          {me.mfa.enrolled ? (
            <form onSubmit={regenerate} noValidate>
              <ErrorNotice error={error} />
              <TextField
                label="Authenticator code"
                hint="Enter the current 6-digit code to get a new set of backup codes. The old ones stop working."
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
              />
              <Button type="submit" disabled={busy || code.trim().length < 6}>
                {busy ? 'Working…' : 'Get new backup codes'}
              </Button>
            </form>
          ) : (
            <Notice kind="info">
              Two-step is set up at your next sign-in. Sign out and sign in again to do it.
            </Notice>
          )}
          {codes ? (
            <Notice kind="warning" role="status">
              <p>
                <strong>Save these backup codes now.</strong> They are shown once. Each works one
                time.
              </p>
              <ul className="codes">
                {codes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </Notice>
          ) : null}
          <h2>Where you are signed in</h2>
          <ErrorNotice error={sessionsError} />
          <DataTable caption="Your active sessions">
            <thead>
              <tr>
                <th scope="col">Device</th>
                <th scope="col">Last used</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {(sessions ?? []).map((row) => (
                <tr key={row.id}>
                  <th scope="row">
                    {row.deviceName ?? 'Unknown device'}
                    {row.current ? ' (this browser)' : ''}
                  </th>
                  <td>{new Date(row.lastUsedAt).toLocaleString()}</td>
                  <td>
                    {row.current ? (
                      '—'
                    ) : (
                      <Button
                        variant="secondary"
                        className="btn-sm"
                        onClick={() => void endSession(row.id)}
                      >
                        Sign out
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          <p>
            <Button variant="secondary" onClick={() => void signOut('signed_out')}>
              Sign out of this browser
            </Button>
          </p>
        </>
      ) : null}
    </ScreenGate>
  );
}
