'use client';

import { AuthCard, Button, Notice, TextField } from '@bellnova/ui';
import { ConsoleAuthPage, SignInSteps } from '@/auth/auth-frame';
import Link from 'next/link';
import {
  confirmTwoStep,
  initialLoginState,
  loginReducer,
  normalisePhoneInput,
  PHONE_HINT_PATTERN,
  requestCode,
  verifyOtp,
  verifyTwoStep,
  type EnrolmentReason,
  type TokenGrant,
} from '@bellnova/web-session';
import { useRouter, useSearchParams } from 'next/navigation';
import QRCode from 'qrcode';
import { Suspense, useEffect, useReducer, useState } from 'react';
import type { FormEvent } from 'react';
import { API_BASE_URL } from '@/api/client';
import { ApiError } from '@/api/errors';
import { ErrorNotice } from '@/ui/error-notice';
import { safeReturnPath } from './permissions';
import { useSession } from './session-provider';

const BRAND = 'BELNOVA · Admin & Finance';

/** Screen IDs for the enrolment step (the same form, explained differently). */
const ENROL_SCREEN: Record<EnrolmentReason, { id: string; title: string; lead: string }> = {
  FIRST_TIME: {
    id: 'AU-08',
    title: 'Set up two-step verification',
    lead: 'Your role needs a second step when you sign in. Set up an authenticator app once.',
  },
  ADMIN_RESET: {
    id: 'AU-09',
    title: 'Set up two-step verification again',
    lead: 'An administrator reset your two-step verification. Set up your authenticator app again.',
  },
  RECOVERY: {
    id: 'AU-05',
    title: 'Set up two-step verification again',
    lead: 'Your recovery request was approved. Set up your authenticator app again.',
  },
};

function SignInInner() {
  const router = useRouter();
  const params = useSearchParams();
  const { signedIn } = useSession();
  const [flow, dispatch] = useReducer(loginReducer, initialLoginState);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [twoStepCode, setTwoStepCode] = useState('');
  const [useBackup, setUseBackup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [enrolKey, setEnrolKey] = useState<{ qr: string; manualKey: string } | null>(null);
  const [saved, setSaved] = useState<{ grant: TokenGrant; backupCodes: string[] } | null>(null);

  const reason = params.get('reason');
  const notice =
    reason === 'expired'
      ? 'Your session ended. Sign in again.'
      : reason === 'idle'
        ? 'You were signed out after a period without activity.'
        : null;

  async function finish(grant: TokenGrant) {
    await signedIn(grant);
    router.replace(safeReturnPath(params.get('returnTo')) ?? '/');
  }

  function fail(e: unknown) {
    if (e instanceof ApiError && e.status === 429 && flow.step !== 'code') {
      router.replace('/locked');
      return;
    }
    setError(e);
  }

  async function sendCode(event: FormEvent) {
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
      const result = await requestCode(normalised);
      if (!result.ok) throw new ApiError(result.status, result.body as never);
      dispatch({
        type: 'code_sent',
        phone: normalised,
        resendAfterSeconds: result.body.resendAvailableInSeconds,
        now: Date.now(),
      });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function checkCode(event: FormEvent) {
    event.preventDefault();
    if (flow.step !== 'code') return;
    setError(null);
    setBusy(true);
    try {
      const result = await verifyOtp(flow.phone, code.trim());
      if (!result.ok) throw new ApiError(result.status, result.body as never);
      dispatch({ type: 'verified', outcome: result.body, phone: flow.phone });
      if (result.body.status === 'authenticated') {
        await finish({
          accessToken: result.body.accessToken,
          expiresInSeconds: result.body.expiresInSeconds,
        });
      }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function checkTwoStep(event: FormEvent) {
    event.preventDefault();
    if (flow.step !== 'second_factor') return;
    setError(null);
    setBusy(true);
    try {
      const value = twoStepCode.trim();
      const result = await verifyTwoStep(
        flow.challengeId,
        useBackup ? { backupCode: value } : { code: value },
      );
      if (!result.ok) throw new ApiError(result.status, result.body as never);
      await finish({
        accessToken: result.body.accessToken,
        expiresInSeconds: result.body.expiresInSeconds,
      });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  // Entering the enrolment step: ask the backend for a fresh authenticator key (shown once).
  const enrolChallenge = flow.step === 'enrol' ? flow.challengeId : null;
  useEffect(() => {
    if (!enrolChallenge) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/v1/auth/mfa/enrol`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ mfaChallengeId: enrolChallenge }),
        });
        const body = (await response.json().catch(() => null)) as {
          otpauthUri: string;
          manualKey: string;
        } | null;
        if (!response.ok || !body) throw new ApiError(response.status, body as never);
        const qr = await QRCode.toDataURL(body.otpauthUri, { margin: 1, width: 192 });
        if (!cancelled) setEnrolKey({ qr, manualKey: body.manualKey });
      } catch (e) {
        if (!cancelled) setError(e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enrolChallenge]);

  async function confirmEnrolment(event: FormEvent) {
    event.preventDefault();
    if (flow.step !== 'enrol') return;
    setError(null);
    setBusy(true);
    try {
      const result = await confirmTwoStep(flow.challengeId, twoStepCode.trim());
      if (!result.ok) throw new ApiError(result.status, result.body as never);
      setSaved({
        grant: {
          accessToken: result.body.accessToken,
          expiresInSeconds: result.body.expiresInSeconds,
        },
        backupCodes: result.body.backupCodes,
      });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConsoleAuthPage>
      {saved ? (
        <AuthCard
          brand={BRAND}
          title={
            flow.step === 'enrol' && flow.reason === 'RECOVERY'
              ? 'Two-step reset complete'
              : 'Save your backup codes'
          }
        >
          <div
            data-screen-id={flow.step === 'enrol' && flow.reason === 'RECOVERY' ? 'AU-06' : 'AU-08'}
          >
            <p>
              Each code works once if you lose your phone. <strong>They are shown only now.</strong>
            </p>
            <ul className="codes" aria-label="Backup codes">
              {saved.backupCodes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <Button onClick={() => void finish(saved.grant)}>I have saved them, continue</Button>
          </div>
        </AuthCard>
      ) : (
        <AuthCard
          brand={BRAND}
          title={flow.step === 'enrol' ? ENROL_SCREEN[flow.reason].title : 'Sign in'}
        >
          {flow.step === 'phone' || flow.step === 'code' || flow.step === 'second_factor' ? (
            <SignInSteps current={flow.step === 'phone' ? 1 : flow.step === 'code' ? 2 : 3} />
          ) : null}
          {notice ? <Notice kind="info">{notice}</Notice> : null}
          <ErrorNotice error={error} />

          {flow.step === 'phone' ? (
            <form onSubmit={sendCode} noValidate data-screen-id="AU-01">
              <TextField
                label="Mobile number"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                hint="We will send a one-time code to this number. Accounts are created by invite."
                error={fieldError ?? undefined}
                required
              />
              <Button type="submit" disabled={busy}>
                {busy ? 'Sending…' : 'Send code'}
              </Button>
              <p>
                <Link href="/recovery">Can’t sign in?</Link>
              </p>
            </form>
          ) : null}

          {flow.step === 'code' ? (
            <form onSubmit={checkCode} noValidate data-screen-id="AU-01">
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
                {busy ? 'Checking…' : 'Continue'}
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
            <form onSubmit={checkTwoStep} noValidate data-screen-id="AU-02">
              <p>
                {useBackup
                  ? 'Enter one of your saved backup codes.'
                  : 'Enter the 6-digit code from your authenticator app.'}
              </p>
              <TextField
                label={useBackup ? 'Backup code' : 'Verification code'}
                inputMode={useBackup ? 'text' : 'numeric'}
                autoComplete="one-time-code"
                value={twoStepCode}
                onChange={(e) => setTwoStepCode(e.target.value)}
                required
              />
              <Button type="submit" disabled={busy || twoStepCode.trim().length === 0}>
                {busy ? 'Checking…' : 'Verify'}
              </Button>{' '}
              <Button
                variant="secondary"
                onClick={() => {
                  setUseBackup(!useBackup);
                  setTwoStepCode('');
                  setError(null);
                }}
              >
                {useBackup ? 'Use the authenticator app' : 'Use a backup code'}
              </Button>
              <p>
                <Link href="/recovery">Lost your phone?</Link>
              </p>
            </form>
          ) : null}

          {flow.step === 'enrol' ? (
            <form
              onSubmit={confirmEnrolment}
              noValidate
              data-screen-id={ENROL_SCREEN[flow.reason].id}
            >
              <p>{ENROL_SCREEN[flow.reason].lead}</p>
              {enrolKey ? (
                <>
                  <p>1. Scan this code with an authenticator app, or type the key.</p>
                  <p className="qr">
                    {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL, not a remote image */}
                    <img
                      src={enrolKey.qr}
                      width={192}
                      height={192}
                      alt="QR code for your authenticator app"
                    />
                  </p>
                  <p>
                    Key: <strong>{enrolKey.manualKey}</strong>
                  </p>
                  <TextField
                    label="2. Enter the 6-digit code it shows"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={twoStepCode}
                    onChange={(e) => setTwoStepCode(e.target.value)}
                    required
                  />
                  <Button type="submit" disabled={busy || twoStepCode.trim().length === 0}>
                    {busy ? 'Checking…' : 'Verify and continue'}
                  </Button>
                </>
              ) : (
                <p role="status">Preparing your authenticator key…</p>
              )}
            </form>
          ) : null}
        </AuthCard>
      )}
    </ConsoleAuthPage>
  );
}

export function LoginFlow() {
  return (
    <Suspense fallback={null}>
      <SignInInner />
    </Suspense>
  );
}
