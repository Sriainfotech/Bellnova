'use client';

import { Notice, StandInBanner } from '@bellnova/ui';
import type { ReactNode } from 'react';
import { gatewayModeLabel } from './labels';

/**
 * A new key for one money action. The dialog keeps it for as long as it is open, so pressing the button
 * again after a network failure sends the SAME key and the backend never repeats the money movement.
 */
export function newIdempotencyKey(): string {
  return `ui-${globalThis.crypto.randomUUID()}`;
}

/** Shown wherever a seeded demo value (fare, tax, fee) is on screen, so it is never mistaken for a real one. */
export function PlaceholderBanner({ children }: { children?: ReactNode }) {
  return (
    <Notice kind="warning" role="status">
      <strong>Placeholder values.</strong>{' '}
      {children ??
        'Some fares, tax rates and fees on this page were made up for the local demo. The client has not signed them off (OQ-019, OQ-022). Do not use them for real billing.'}
    </Notice>
  );
}

/** A mock gateway is always said out loud (rule 10): nothing it does moves real money. */
export function GatewayNotice({ mode }: { mode: string | undefined }) {
  if (!mode) return null;
  if (mode === 'mock') {
    return (
      <StandInBanner>
        {gatewayModeLabel(mode)}: captures and refunds here only change records in this system. No
        real money moves.
      </StandInBanner>
    );
  }
  if (mode === 'not_configured') {
    return (
      <Notice kind="warning" role="status">
        {gatewayModeLabel(mode)}. Authorised payments cannot be captured until one is set up.
      </Notice>
    );
  }
  return null;
}

/** "BN/2026-27/000001" style numbers must never wrap in the middle. */
export function DocNumber({ children }: { children: ReactNode }) {
  return <span style={{ whiteSpace: 'nowrap' }}>{children}</span>;
}
