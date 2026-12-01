'use client';

import { AuthCard, Button, Notice, TextField } from '@bellnova/ui';
import { useReducer, useState } from 'react';
import type { FormEvent } from 'react';
import type { components } from '@/api/schema';
import { ApiError } from '@/api/errors';
import { ApiErrorPanel } from '@/ui/api-error-panel';
import {
  initialLoginState,
  loginReducer,
  normalisePhoneInput,
  PHONE_HINT_PATTERN,
  type VerifyOutcome,
} from './login-flow';
import type { TokenGrant } from './token-store';

type OtpRequestResponse = components['schemas']['RequestOtpResponse'];

async function postJson(url: string, body: unknown): Promise<{ status: number; body: unknown }> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
  });
  const parsed: unknown = await response.json().catch(() => null);
  return { status: response.status, body: parsed };
}

type Props = {
  /** Called once the backend has accepted the sign-in and the access token is available. */
  onAuthenticated: (grant: TokenGrant) => void | Promise<void>;
  notice?: string;
};

export function LoginForm({ onAuthenticated, notice }: Props) {
  const [flow, dispatch] = useReducer(loginReducer, initialLoginState);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  async function requestCode(event: FormEvent) {
    event.preventDefault();
    const normalised = normalisePhoneInput(phone);
    if (!PHONE_HINT_PATTERN.test(normalised)) {
      setFieldError('Enter the mobile number with its country code, for example +91 98765 43210.');
      return;
    }
    setFieldError(null);
    setError(null);
    setBusy(true);
    try {
      const result = await postJson('/session/otp-request', { phone: normalised });
      if (result.status < 200 || result.status >= 300) {
        throw new ApiError(result.status, result.body as never);
      }
      const body = result.body as OtpRequestResponse;
      dispatch({
        type: 'code_sent',
        phone: normalised,
        resendAfterSeconds: body.resendAvailableInSeconds,
        now: Date.now(),
      });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(event: FormEvent) {
    event.preventDefault();
    if (flow.step !== 'code') return;
    setError(null);
    setBusy(true);
    try {
      const result = await postJson('/session/verify', { phone: flow.phone, code: code.trim() });
      if (result.status < 200 || result.status >= 300) {
        throw new ApiError(result.status, result.body as never);
      }
      const outcome = result.body as VerifyOutcome;
      dispatch({ type: 'verified', outcome, phone: flow.phone });
      if (outcome.status === 'authenticated') {
        await onAuthenticated({
          accessToken: outcome.accessToken,
          expiresInSeconds: outcome.expiresInSeconds,
        });
      }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthCard brand="BELLNOVA · Command Centre" title="Sign in">
      {notice ? <Notice kind="info">{notice}</Notice> : null}
      {error ? <ApiErrorPanel error={error} signingIn /> : null}

      {flow.step === 'phone' ? (
        <form onSubmit={requestCode} noValidate>
          <TextField
            label="Mobile number"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            hint="We will send a one-time code to this number."
            error={fieldError ?? undefined}
            required
          />
          <Button type="submit" disabled={busy}>
            {busy ? 'Sending…' : 'Send code'}
          </Button>
        </form>
      ) : null}

      {flow.step === 'code' ? (
        <form onSubmit={verifyCode} noValidate>
          <p>
            Enter the code sent to <strong>{flow.phone}</strong>.
          </p>
          <TextField
            label="One-time code"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
          />
          <Button type="submit" disabled={busy || code.trim().length === 0}>
            {busy ? 'Checking…' : 'Sign in'}
          </Button>{' '}
          <Button
            variant="secondary"
            onClick={() => {
              setCode('');
              setError(null);
              dispatch({ type: 'change_number' });
            }}
          >
            Use a different number
          </Button>
        </form>
      ) : null}

      {flow.step === 'second_factor' ? (
        <Notice kind="info">
          An extra verification step is required for your role. This step is not available yet (open
          question OQ-007); please contact your administrator.
        </Notice>
      ) : null}
    </AuthCard>
  );
}
