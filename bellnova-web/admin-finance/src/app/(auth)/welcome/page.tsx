'use client';

import { AuthCard, Button, TextField } from '@bellnova/ui';
import { ConsoleAuthPage } from '@/auth/auth-frame';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { unwrap } from '@/api/errors';
import { useSession } from '@/auth/session-provider';
import { ErrorNotice } from '@/ui/error-notice';

/** AU-07: first sign-in. The person was added by a Super Admin and confirms how their name is shown. */
export default function WelcomePage() {
  const router = useRouter();
  const { state, api, reloadMe } = useSession();
  const [name, setName] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (state.status === 'anonymous') router.replace('/login');
    if (state.status === 'authenticated' && state.me.displayName) router.replace('/');
  }, [state, router]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      unwrap(await api.PATCH('/api/v1/users/me', { body: { displayName: name.trim() } }));
      await reloadMe();
      router.replace('/');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConsoleAuthPage>
      <AuthCard brand="BELNOVA · Admin & Finance" title="Welcome to the console">
        <form onSubmit={save} noValidate data-screen-id="AU-07">
          <p>Confirm your name. It appears in the audit trail next to the actions you take.</p>
          <ErrorNotice error={error} />
          <TextField
            label="Full name"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <Button type="submit" disabled={busy || name.trim().length === 0}>
            {busy ? 'Saving…' : 'Continue'}
          </Button>
        </form>
      </AuthCard>
    </ConsoleAuthPage>
  );
}
