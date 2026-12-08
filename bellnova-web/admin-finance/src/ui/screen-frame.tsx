'use client';

import { Button, Notice } from '@bellnova/ui';
import Link from 'next/link';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { unwrap } from '@/api/errors';
import { heldPermissions } from '@/auth/permissions';
import { useSession } from '@/auth/session-provider';
import { APP_AREAS, canOpen, screenById, type ScreenDef } from '@/screens/registry';
import { ErrorNotice } from './error-notice';
import { ScreenGuide } from './screen-guide';

/** Where the screen sits: its app area, then (for a detail screen) the list it belongs to. */
export function Breadcrumbs({ screen }: { screen: ScreenDef }) {
  const area = APP_AREAS.find((a) => a.area === screen.area);
  if (!area) return null;
  const home = screenById(area.home);
  const parent = screen.id.endsWith('.2') ? screenById(screen.id.slice(0, -2)) : undefined;
  return (
    <nav className="breadcrumbs" aria-label="Breadcrumb">
      <ol>
        <li>
          {home && home.id !== screen.id ? (
            <Link href={home.route}>{area.label}</Link>
          ) : (
            <span>{area.label}</span>
          )}
        </li>
        {parent && parent.id !== area.home ? (
          <li>
            <Link href={parent.route}>{parent.title}</Link>
          </li>
        ) : null}
        <li>
          <span aria-current="page">{screen.title}</span>
        </li>
      </ol>
    </nav>
  );
}

/** Title row with the fixed screen ID, shared by every screen, then its plain-language guide. */
export function ScreenHeader({ screen, children }: { screen: ScreenDef; children?: ReactNode }) {
  return (
    <>
      <header className="page-header">
        <Breadcrumbs screen={screen} />
        <h1>
          <span className="screen-id">{screen.id}</span>
          {screen.title}
        </h1>
        <ScreenGuide screenId={screen.id} />
      </header>
      {children}
    </>
  );
}

/** AU-12: shown inside the console when the person's role does not include the screen. */
export function AccessDenied({ screen }: { screen: ScreenDef | undefined }) {
  const { api } = useSession();
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function request() {
    if (!screen) return;
    setBusy(true);
    setError(null);
    try {
      unwrap(await api.POST('/api/v1/iam/access-requests', { body: { screenId: screen.id } }));
      setSent(true);
    } catch (e) {
      // "Already asked" is not a failure from the person's point of view.
      if (e instanceof Error && /already asked/i.test(e.message)) setSent(true);
      else setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section data-screen-id="AU-12" aria-labelledby="denied-title">
      <h1 id="denied-title">
        <span className="screen-id">AU-12</span>You don’t have access to this page
      </h1>
      <p>
        Your role doesn’t include {screen ? <strong>{screen.title}</strong> : 'this module'}. Ask a
        Super Admin if you need it for your work.
      </p>
      <ErrorNotice error={error} />
      {sent ? (
        <Notice kind="success" role="status">
          Request sent. A Super Admin will review it.
        </Notice>
      ) : (
        <p>
          <Button onClick={() => void request()} disabled={busy || !screen}>
            {busy ? 'Sending…' : 'Request access'}
          </Button>{' '}
          <Link href="/">Go to my dashboard</Link>
        </p>
      )}
    </section>
  );
}

/** Wraps a screen: shows AU-12 when the person's permissions do not include it (the backend still enforces). */
export function ScreenGate({ screen, children }: { screen: ScreenDef; children: ReactNode }) {
  const { state } = useSession();
  const held = state.status === 'authenticated' ? heldPermissions(state.me) : [];
  if (!canOpen(screen, held)) return <AccessDenied screen={screen} />;
  return <section data-screen-id={screen.id}>{children}</section>;
}

/** A screen that a later phase builds: labelled, still permission-checked. */
export function ComingSoon({ screen }: { screen: ScreenDef }) {
  return (
    <ScreenGate screen={screen}>
      <ScreenHeader screen={screen} />
      <Notice kind="info">
        <strong>Coming in Phase {screen.phase}.</strong> This screen is in the plan and keeps its ID
        and address, so links and tests written now stay valid.
      </Notice>
    </ScreenGate>
  );
}
