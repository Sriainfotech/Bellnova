'use client';

import { AuthCard, Button, TextArea, TextField } from '@bellnova/ui';
import { ConsoleAuthPage } from '@/auth/auth-frame';
import Link from 'next/link';
import { normalisePhoneInput, PHONE_HINT_PATTERN } from '@bellnova/web-session';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { API_BASE_URL } from '@/api/client';
import { ApiError } from '@/api/errors';
import { ErrorNotice } from '@/ui/error-notice';

/**
 * AU-03: "Can't sign in". Staff sign in with a mobile code and an authenticator, so there is no password
 * to reset: a lost phone or authenticator is handled by asking a Super Admin (D-01).
 */
export default function RecoveryPage() {
  const router = useRouter();
  const [phone, setPhone] = useState('');
  const [reason, setReason] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const normalised = normalisePhoneInput(phone);
    if (!PHONE_HINT_PATTERN.test(normalised)) {
      setFieldError('Enter the mobile number with its country code, for example +91 98765 43210.');
      return;
    }
    if (reason.trim().length < 3) {
      setFieldError('Tell the Super Admin what happened, in a few words.');
      return;
    }
    setFieldError(null);
    setError(null);
    setBusy(true);
    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/auth/recovery-requests`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone: normalised, reason: reason.trim() }),
      });
      if (!response.ok) {
        throw new ApiError(response.status, (await response.json().catch(() => null)) as never);
      }
      router.push('/recovery/sent');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConsoleAuthPage>
      <AuthCard brand="BELNOVA · Admin & Finance" title="Can’t sign in">
        <form onSubmit={submit} noValidate data-screen-id="AU-03">
          <p>
            Lost your phone or your authenticator app? Ask a Super Admin to reset your two-step
            verification.
          </p>
          <ErrorNotice error={error} />
          <TextField
            label="Mobile number"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            required
          />
          <TextArea
            label="What happened?"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            error={fieldError ?? undefined}
            required
          />
          <Button type="submit" disabled={busy}>
            {busy ? 'Sending…' : 'Send request'}
          </Button>{' '}
          <Link href="/login">Back to sign in</Link>
        </form>
      </AuthCard>
    </ConsoleAuthPage>
  );
}
