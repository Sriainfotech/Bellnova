'use client';

import { useId, useReducer, useState } from 'react';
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
  const phoneId = useId();
  const codeId = useId();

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
    <div className="auth-card">
      <div className="brand">BELLNOVA · Command Centre</div>
      <h1>Sign in</h1>
      {notice ? (
        <div className="notice notice-info" role="status">
          {notice}
        </div>
      ) : null}
      {error ? <ApiErrorPanel error={error} signingIn /> : null}

      {flow.step === 'phone' ? (
        <form onSubmit={requestCode} noValidate>
          <div className="field">
            <label htmlFor={phoneId}>Mobile number</label>
            <input
              id={phoneId}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              aria-describedby={`${phoneId}-hint`}
              aria-invalid={fieldError ? true : undefined}
              required
            />
            <span id={`${phoneId}-hint`} className="hint">
              {fieldError ?? 'We will send a one-time code to this number.'}
            </span>
          </div>
          <button className="btn" type="submit" disabled={busy}>
            {busy ? 'Sending…' : 'Send code'}
          </button>
        </form>
      ) : null}

      {flow.step === 'code' ? (
        <form onSubmit={verifyCode} noValidate>
          <p>
            Enter the code sent to <strong>{flow.phone}</strong>.
          </p>
          <div className="field">
            <label htmlFor={codeId}>One-time code</label>
            <input
              id={codeId}
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
            />
          </div>
          <button className="btn" type="submit" disabled={busy || code.trim().length === 0}>
            {busy ? 'Checking…' : 'Sign in'}
          </button>{' '}
          <button
            className="btn btn-secondary"
            type="button"
            onClick={() => {
              setCode('');
              setError(null);
              dispatch({ type: 'change_number' });
            }}
          >
            Use a different number
          </button>
        </form>
      ) : null}

      {flow.step === 'second_factor' ? (
        <div role="status" className="notice notice-info">
          An extra verification step is required for your role. This step is not available yet (open
          question OQ-007); please contact your administrator.
        </div>
      ) : null}
    </div>
  );
}
