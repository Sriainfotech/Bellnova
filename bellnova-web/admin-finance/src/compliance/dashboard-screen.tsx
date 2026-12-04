'use client';

import { DataTable, Notice, StatGrid, StatTile } from '@bellnova/ui';
import Link from 'next/link';
import { useCallback } from 'react';
import { unwrap } from '@/api/errors';
import { useSession } from '@/auth/session-provider';
import { ErrorNotice } from '@/ui/error-notice';
import { useResource } from '@/ui/use-resource';
import { documentLabel, formatDateTime, SUBJECT_LABEL } from './labels';

/** Where the detail screen of a queued subject lives. */
export const subjectPath = (type: string, subjectId: string, organizationId: string): string =>
  type === 'PARTNER'
    ? `/admin/partners/${organizationId}`
    : type === 'VEHICLE'
      ? `/admin/vehicles/${subjectId}`
      : `/admin/crew/${subjectId}`;

const SHOWN = 10;

/** A-01: what is waiting for a compliance decision. Every number comes from the backend. */
export function DashboardScreen() {
  const { api, can } = useSession();
  const canReview = can('platform.compliance.review');

  const fetchAll = useCallback(async () => {
    const summary = unwrap(await api.GET('/api/v1/admin/summary'));
    const queue = canReview ? unwrap(await api.GET('/api/v1/compliance/review-queue')) : null;
    return { summary, queue };
  }, [api, canReview]);
  const { data, error } = useResource(fetchAll);

  if (!data) {
    return (
      <>
        <ErrorNotice error={error} />
        {error ? null : <p role="status">Loading the dashboard…</p>}
      </>
    );
  }
  const { summary, queue } = data;
  const tiles = [
    { key: 'orgsToReview', label: 'Organisations to review', hint: 'waiting for a decision' },
    { key: 'documentsPending', label: 'Documents waiting', hint: 'waiting to be verified' },
    { key: 'crewPending', label: 'Crew waiting for review', hint: 'drivers and attendants' },
    { key: 'expiringWithin30', label: 'Expiring in 30 days', hint: 'verified documents' },
    { key: 'ineligibleOrBlocked', label: 'Vehicles not eligible', hint: 'ineligible or blocked' },
  ] as const;
  const shown = tiles.filter((t) => summary[t.key] !== undefined);

  return (
    <>
      <p>What needs a compliance decision now. Numbers update when you open this page.</p>
      {shown.length === 0 ? (
        <Notice kind="info">Your role has no queue counts to show here.</Notice>
      ) : (
        <StatGrid>
          {shown.map((t) => (
            <StatTile key={t.key} label={t.label} value={summary[t.key] ?? 0} hint={t.hint} />
          ))}
        </StatGrid>
      )}

      {queue ? (
        <>
          <h2>Waiting for a decision</h2>
          {queue.resources.length === 0 ? (
            <Notice kind="success" role="status">
              Nothing is waiting for a decision. New submissions appear here.
            </Notice>
          ) : (
            <DataTable caption="Organisations, vehicles and crew waiting for a decision">
              <thead>
                <tr>
                  <th scope="col">What</th>
                  <th scope="col">Organisation</th>
                  <th scope="col">Waiting since</th>
                  <th scope="col">Open</th>
                </tr>
              </thead>
              <tbody>
                {queue.resources.slice(0, SHOWN).map((r) => (
                  <tr key={`${r.subjectType}-${r.subjectId}`}>
                    <th scope="row">{SUBJECT_LABEL[r.subjectType] ?? r.subjectType}</th>
                    <td>{r.organizationName}</td>
                    <td>{formatDateTime(r.submittedAt)}</td>
                    <td>
                      <Link href={subjectPath(r.subjectType, r.subjectId, r.organizationId)}>
                        Review {r.organizationName}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
          {queue.resources.length > SHOWN ? (
            <p>
              Showing {SHOWN} of {queue.resources.length}. Use{' '}
              <Link href="/admin/partners">Partner organisations</Link>,{' '}
              <Link href="/admin/vehicles">Vehicle compliance</Link> or{' '}
              <Link href="/admin/crew">Driver &amp; crew compliance</Link> for the full lists.
            </p>
          ) : null}

          <h2>Documents waiting to be verified</h2>
          {queue.documents.length === 0 ? (
            <p>No documents are waiting.</p>
          ) : (
            <DataTable caption="Documents waiting to be verified">
              <thead>
                <tr>
                  <th scope="col">Document</th>
                  <th scope="col">Belongs to</th>
                  <th scope="col">Organisation</th>
                  <th scope="col">Added</th>
                  <th scope="col">Open</th>
                </tr>
              </thead>
              <tbody>
                {queue.documents.slice(0, SHOWN).map((d) => (
                  <tr key={d.documentId}>
                    <th scope="row">{documentLabel(d.documentType)}</th>
                    <td>{SUBJECT_LABEL[d.subjectType] ?? d.subjectType}</td>
                    <td>{d.organizationName}</td>
                    <td>{formatDateTime(d.addedAt)}</td>
                    <td>
                      <Link href={subjectPath(d.subjectType, d.subjectId, d.organizationId)}>
                        Open {documentLabel(d.documentType)}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
        </>
      ) : null}
    </>
  );
}
