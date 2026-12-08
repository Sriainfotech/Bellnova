'use client';

import { Button, DataTable, Notice, StatGrid, StatTile, StatusBadge } from '@bellnova/ui';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/auth/session-provider';
import { documentLabel, formatDate, formatDateTime } from '@/compliance/labels';
import { EmptyRow } from '@/ui/empty-row';
import { ErrorNotice } from '@/ui/error-notice';
import { useResource } from '@/ui/use-resource';
import {
  daysLeftText,
  EXPIRY_BUCKETS,
  expiryBucket,
  RUN_OUTCOME_LABEL,
  runOutcomeTone,
  SUBJECT_TYPE_LABEL,
} from './labels';

type Sweep = components['schemas']['SweepResponse'];

/** Where a person can act on a document: the page of whatever it belongs to. */
function subjectLink(item: {
  subjectType: string;
  subjectId: string;
  organizationId: string;
}): string {
  if (item.subjectType === 'VEHICLE') return `/admin/vehicles/${item.subjectId}`;
  if (item.subjectType === 'CREW') return `/admin/crew/${item.subjectId}`;
  return `/admin/partners/${item.organizationId}`;
}

function sweepMessage(sweep: Sweep): string {
  if (sweep.skipped) {
    return 'The check did not run: another run is in progress. Nothing was changed.';
  }
  const n = sweep.expired.length;
  return n === 0
    ? `Checked ${formatDate(sweep.today)}. Nothing newly expired.`
    : `Checked ${formatDate(sweep.today)}. ${n} ${n === 1 ? 'item' : 'items'} marked expired; ${n === 1 ? 'its vehicle is' : 'their vehicles are'} no longer eligible.`;
}

/** A-06: documents that are about to expire or have expired, renewals waiting, and the nightly check. */
export function ExpiryScreen() {
  const { api, can } = useSession();
  const [notice, setNotice] = useState<string | null>(null);
  const [runError, setRunError] = useState<unknown>(null);
  const [running, setRunning] = useState(false);

  const fetchAll = useCallback(async () => {
    const [expiring, renewals, runs] = await Promise.all([
      api.GET('/api/v1/compliance/expiring', {
        params: { query: { withinDays: 30, includeExpired: true } },
      }),
      api.GET('/api/v1/compliance/renewals'),
      api.GET('/api/v1/compliance/expiry-sweep/runs'),
    ]);
    return { expiring: unwrap(expiring), renewals: unwrap(renewals), runs: unwrap(runs) };
  }, [api]);
  const { data, error, reload } = useResource(fetchAll);

  async function runCheck() {
    setRunning(true);
    setRunError(null);
    setNotice(null);
    try {
      setNotice(sweepMessage(unwrap(await api.POST('/api/v1/compliance/expiry-sweep'))));
      reload();
    } catch (e) {
      setRunError(e);
    } finally {
      setRunning(false);
    }
  }

  if (!data) {
    return (
      <>
        <ErrorNotice error={error} />
        {error ? null : <p role="status">Loading expiring documents…</p>}
      </>
    );
  }
  const { expiring, renewals, runs } = data;
  const counts = new Map(
    EXPIRY_BUCKETS.map((b) => [
      b.id,
      expiring.filter((d) => expiryBucket(d.daysRemaining) === b.id).length,
    ]),
  );
  const rows = [...expiring].sort((a, b) => a.daysRemaining - b.daysRemaining);

  return (
    <>
      <p>
        Partners are reminded before a document runs out. A document past its date makes its vehicle
        ineligible straight away; the nightly check records it and tells the partner.
      </p>
      {can('platform.compliance.review') ? (
        <p>
          <Button onClick={() => void runCheck()} disabled={running}>
            {running ? 'Checking…' : 'Run nightly expiry check'}
          </Button>
        </p>
      ) : null}
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      <ErrorNotice error={runError} />

      <StatGrid>
        {EXPIRY_BUCKETS.map((b) => (
          <StatTile
            key={b.id}
            label={b.label}
            value={counts.get(b.id) ?? 0}
            tone={b.id === 'expired' && (counts.get(b.id) ?? 0) > 0 ? 'danger' : undefined}
          />
        ))}
        <StatTile label="Renewals to review" value={renewals.length} />
      </StatGrid>

      <section aria-labelledby="expiry-renewals">
        <h2 id="expiry-renewals">Renewals waiting for review</h2>
        <DataTable caption="Renewal documents with the dates they would extend">
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col">Organisation</th>
              <th scope="col">Document</th>
              <th scope="col">Current until</th>
              <th scope="col">Renewal until</th>
              <th scope="col">Sent</th>
            </tr>
          </thead>
          <tbody>
            {renewals.length === 0 ? (
              <EmptyRow colSpan={6} title="No renewals are waiting.">
                Renewals appear once partners have verified documents that carry an expiry date. The
                nightly check keeps this list current.
              </EmptyRow>
            ) : (
              renewals.map((r) => (
                <tr key={r.documentId}>
                  <th scope="row">
                    <Link href={subjectLink(r)}>
                      Review {(SUBJECT_TYPE_LABEL[r.subjectType] ?? r.subjectType).toLowerCase()}
                    </Link>
                  </th>
                  <td>{r.organizationName}</td>
                  <td>{documentLabel(r.documentType)}</td>
                  <td>{formatDate(r.currentExpiry)}</td>
                  <td>{formatDate(r.renewalExpiry)}</td>
                  <td>{formatDateTime(r.submittedAt)}</td>
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
      </section>

      <section aria-labelledby="expiry-list">
        <h2 id="expiry-list">Expiring and expired documents</h2>
        <DataTable caption="Documents that expire within 30 days or have expired">
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col">Organisation</th>
              <th scope="col">Document</th>
              <th scope="col">Valid until</th>
              <th scope="col">When</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5}>Nothing expires in the next 30 days.</td>
              </tr>
            ) : (
              rows.map((d) => (
                <tr key={d.documentId}>
                  <th scope="row">
                    <Link href={subjectLink(d)}>
                      {SUBJECT_TYPE_LABEL[d.subjectType] ?? d.subjectType}
                    </Link>
                  </th>
                  <td>{d.organizationName}</td>
                  <td>{documentLabel(d.documentType)}</td>
                  <td>{formatDate(d.expiryDate)}</td>
                  <td>
                    <StatusBadge
                      tone={
                        d.daysRemaining < 0 ? 'danger' : d.daysRemaining <= 7 ? 'warning' : 'info'
                      }
                    >
                      {daysLeftText(d.daysRemaining)}
                    </StatusBadge>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
      </section>

      <section aria-labelledby="expiry-runs">
        <h2 id="expiry-runs">Recent checks</h2>
        <DataTable caption="Recent expiry checks">
          <thead>
            <tr>
              <th scope="col">Started</th>
              <th scope="col">Started by</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {runs.length === 0 ? (
              <tr>
                <td colSpan={3}>No check has run yet.</td>
              </tr>
            ) : (
              runs.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{formatDateTime(r.startedAt)}</th>
                  <td>{r.trigger === 'MANUAL' ? 'A person' : 'The schedule'}</td>
                  <td>
                    <StatusBadge tone={runOutcomeTone(r.outcome)}>
                      {RUN_OUTCOME_LABEL[r.outcome] ?? r.outcome}
                    </StatusBadge>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </DataTable>
      </section>
    </>
  );
}
