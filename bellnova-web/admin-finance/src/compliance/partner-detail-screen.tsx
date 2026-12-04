'use client';

import { Button, DataTable, Notice, StatusBadge } from '@bellnova/ui';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import { useSession } from '@/auth/session-provider';
import { ErrorNotice } from '@/ui/error-notice';
import { useResource } from '@/ui/use-resource';
import {
  categoryLabel,
  ELIGIBILITY_LABEL,
  eligibilityTone,
  formatDateTime,
  STAGE_LABEL,
  stageTone,
} from './labels';
import { DecisionBar, DocumentsTable, Facts, HistoryList } from './parts';

const SOURCE_LABEL: Record<string, string> = {
  FLEET_PORTAL: 'Fleet Portal sign-up',
  ADMIN: 'Created by admin',
};

/** A-02.2: one partner organisation, its documents, its vehicles and the decision. */
export function PartnerDetailScreen() {
  const { organizationId } = useParams<{ organizationId: string }>();
  const { api, can } = useSession();
  const [notice, setNotice] = useState<string | null>(null);
  const [startError, setStartError] = useState<unknown>(null);

  const fetchDetail = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/compliance/partners/{organizationId}', {
          params: { path: { organizationId } },
        }),
      ),
    [api, organizationId],
  );
  const { data, error, reload } = useResource(fetchDetail);

  if (!data) {
    return (
      <>
        <ErrorNotice error={error} />
        {error ? (
          <p>
            <Link href="/admin/partners">Back to partner organisations</Link>
          </p>
        ) : (
          <p role="status">Loading the organisation…</p>
        )}
      </>
    );
  }

  const canDecide = can('platform.compliance.review') && data.review?.conflictOfInterest === false;

  async function startReview() {
    setStartError(null);
    try {
      unwrap(
        await api.POST('/api/v1/compliance/partners/{organizationId}/review-start', {
          params: { path: { organizationId } },
        }),
      );
      setNotice('Review started. Others can see that you are working on it.');
      reload();
    } catch (e) {
      setStartError(e);
    }
  }

  return (
    <>
      <p>
        <Link href="/admin/partners">Back to partner organisations</Link>
      </p>
      <h2>
        {data.name}{' '}
        <StatusBadge tone={stageTone(data.stage)}>
          {STAGE_LABEL[data.stage] ?? data.stage}
        </StatusBadge>
      </h2>
      {data.organizationStatus !== 'ACTIVE' ? (
        <Notice kind="warning">
          This organisation account is {data.organizationStatus.toLowerCase()}.
        </Notice>
      ) : null}
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      <ErrorNotice error={startError} />

      {data.profile ? (
        <>
          <Facts
            items={[
              { term: 'Registered name', description: data.profile.legalName },
              { term: 'Address', description: data.profile.registeredAddress },
              { term: 'City', description: data.profile.operatingCity },
              { term: 'How they joined', description: SOURCE_LABEL[data.profile.onboardingSource] },
              ...(data.profile.reviewStartedAt
                ? [
                    {
                      term: 'Review started',
                      description: formatDateTime(data.profile.reviewStartedAt),
                    },
                  ]
                : []),
              ...(data.profile.statusReason
                ? [{ term: 'Latest reason', description: data.profile.statusReason }]
                : []),
            ]}
          />
          {data.review ? (
            <DecisionBar
              organizationId={organizationId}
              subjectType="PARTNER"
              subjectId={organizationId}
              subjectName={data.name}
              review={data.review}
              onDone={(message) => {
                setNotice(message);
                reload();
              }}
            >
              {data.canStartReview ? (
                <Button variant="secondary" onClick={() => void startReview()}>
                  Start review
                </Button>
              ) : null}
            </DecisionBar>
          ) : null}
        </>
      ) : (
        <Notice kind="info">This organisation has not filled in its profile yet.</Notice>
      )}

      <h2>Documents</h2>
      <DocumentsTable
        caption="Organisation documents"
        documents={data.documents}
        organizationId={organizationId}
        canDecide={canDecide}
        onChanged={reload}
        onNotice={setNotice}
      />

      <h2>Vehicles</h2>
      <DataTable caption="Vehicles of this organisation">
        <thead>
          <tr>
            <th scope="col">Registration</th>
            <th scope="col">Type</th>
            <th scope="col">Review status</th>
            <th scope="col">Eligibility</th>
          </tr>
        </thead>
        <tbody>
          {data.vehicles.length === 0 ? (
            <tr>
              <td colSpan={4}>No vehicles registered yet.</td>
            </tr>
          ) : (
            data.vehicles.map((v) => (
              <tr key={v.vehicleId}>
                <th scope="row">
                  <Link href={`/admin/vehicles/${v.vehicleId}`}>{v.registrationNumber}</Link>
                </th>
                <td>{categoryLabel(v.serviceCategory)}</td>
                <td>{STAGE_LABEL[v.complianceStatus] ?? v.complianceStatus}</td>
                <td>
                  <StatusBadge tone={eligibilityTone(v.eligibility)}>
                    {ELIGIBILITY_LABEL[v.eligibility] ?? v.eligibility}
                  </StatusBadge>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </DataTable>

      <h2>History</h2>
      <HistoryList entries={data.history} />
    </>
  );
}
