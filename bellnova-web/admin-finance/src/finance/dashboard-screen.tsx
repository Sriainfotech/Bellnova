'use client';

import { StatGrid, StatTile } from '@bellnova/ui';
import Link from 'next/link';
import { useCallback } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/auth/session-provider';
import { ErrorNotice } from '@/ui/error-notice';
import { useResource } from '@/ui/use-resource';
import { formatMoney } from './labels';
import { GatewayNotice, PlaceholderBanner } from './parts';

type NeedsAction = components['schemas']['NeedsActionItem'];

/** Where "Open" goes for each kind of waiting item. */
function targetOf(item: NeedsAction): string {
  if (item.bookingId) return `/finance/payments/${item.bookingId}`;
  if (item.kind === 'TARIFF_VERSION') return '/finance/tariffs';
  return '/finance/payments';
}

/** F-01: what money is doing today and what is waiting for a person. Every figure comes from the API. */
export function FinanceDashboardScreen() {
  const { api } = useSession();
  const fetchSummary = useCallback(
    async () => unwrap(await api.GET('/api/v1/finance/summary')),
    [api],
  );
  const { data, error } = useResource(fetchSummary);

  if (!data) {
    return (
      <>
        <ErrorNotice error={error} />
        {error ? null : <p role="status">Loading the finance summary…</p>}
      </>
    );
  }
  const { kpis, needsAction } = data;

  return (
    <>
      <p>
        One place for what was collected, what is waiting for a person and what the platform owes
        partners. Amounts are in rupees; the system keeps them in whole paise.
      </p>
      {data.hasPlaceholders ? <PlaceholderBanner /> : null}
      <GatewayNotice mode={data.gateway.mode} />

      <StatGrid>
        <StatTile
          label="Collected (captured)"
          value={formatMoney(kpis.collectedPaise)}
          hint={`${kpis.collectedCount} ${kpis.collectedCount === 1 ? 'payment' : 'payments'}, net of refunds`}
        />
        <StatTile
          label="Awaiting capture"
          value={kpis.awaitingCaptureCount}
          hint={formatMoney(kpis.awaitingCapturePaise)}
          tone={kpis.awaitingCaptureCount > 0 ? 'warning' : undefined}
        />
        <StatTile
          label="Failed payments"
          value={kpis.failedCount}
          tone={kpis.failedCount > 0 ? 'warning' : undefined}
        />
        <StatTile label="Open partner payable" value={formatMoney(kpis.openPartnerPayablePaise)} />
        <StatTile label="Platform revenue" value={formatMoney(kpis.platformRevenuePaise)} />
        <StatTile
          label="Reconciliation exceptions"
          value={kpis.reconciliationExceptions ?? 'Not available'}
          tone={(kpis.reconciliationExceptions ?? 0) > 0 ? 'danger' : undefined}
        />
      </StatGrid>

      <section aria-labelledby="fin-needs-action">
        <h2 id="fin-needs-action">Needs action</h2>
        {needsAction.length === 0 ? (
          <p>Nothing is waiting.</p>
        ) : (
          <ul>
            {needsAction.map((item) => (
              <li key={`${item.kind}-${item.bookingId ?? item.detail}`}>
                <strong>{item.title}</strong> · {item.detail} ·{' '}
                <Link href={targetOf(item)}>Open</Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
