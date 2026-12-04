'use client';

import { DataTable, Notice, StatusBadge } from '@bellnova/ui';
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
  reasonLabel,
  STAGE_LABEL,
  stageTone,
} from './labels';
import { DecisionBar, DocumentsTable, Facts, HistoryList } from './parts';

/** A-04.2: one vehicle, why it is or is not eligible, its documents and the decision. */
export function VehicleDetailScreen() {
  const { vehicleId } = useParams<{ vehicleId: string }>();
  const { api, can } = useSession();
  const [notice, setNotice] = useState<string | null>(null);

  const fetchDetail = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/compliance/vehicles/{vehicleId}', {
          params: { path: { vehicleId } },
        }),
      ),
    [api, vehicleId],
  );
  const { data, error, reload } = useResource(fetchDetail);

  if (!data) {
    return (
      <>
        <ErrorNotice error={error} />
        {error ? (
          <p>
            <Link href="/admin/vehicles">Back to vehicle compliance</Link>
          </p>
        ) : (
          <p role="status">Loading the vehicle…</p>
        )}
      </>
    );
  }
  const { vehicle, eligibility, review } = data;
  const canDecide = can('platform.compliance.review') && !review.conflictOfInterest;
  const equipmentName = new Map(data.equipment.map((e) => [e.equipmentItemId, e.name]));

  return (
    <>
      <p>
        <Link href="/admin/vehicles">Back to vehicle compliance</Link>
      </p>
      <h2>
        {vehicle.registrationNumber}{' '}
        <StatusBadge tone={stageTone(vehicle.complianceStatus)}>
          {STAGE_LABEL[vehicle.complianceStatus] ?? vehicle.complianceStatus}
        </StatusBadge>
      </h2>
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}

      <Facts
        items={[
          {
            term: 'Organisation',
            description: (
              <Link href={`/admin/partners/${vehicle.organizationId}`}>
                {vehicle.organizationName}
              </Link>
            ),
          },
          { term: 'Type', description: categoryLabel(vehicle.serviceCategory) },
          {
            term: 'Vehicle',
            description:
              [vehicle.make, vehicle.model, vehicle.manufactureYear].filter(Boolean).join(' ') ||
              '—',
          },
          ...(vehicle.statusReason
            ? [{ term: 'Latest reason', description: vehicle.statusReason }]
            : []),
        ]}
      />

      <h2>Eligibility</h2>
      <p>
        <StatusBadge tone={eligibilityTone(eligibility.status)}>
          {ELIGIBILITY_LABEL[eligibility.status] ?? eligibility.status}
        </StatusBadge>{' '}
        <small>
          Eligible means it may be offered bookings. It does not say whether it is online.
        </small>
      </p>
      {eligibility.reasons.length === 0 ? (
        <p>Nothing is holding this vehicle back.</p>
      ) : (
        <ul aria-label="Why this vehicle is not eligible">
          {eligibility.reasons.map((r, i) => (
            <li key={`${r.code}-${r.documentTypeCode ?? r.equipmentItemId ?? i}`}>
              {reasonLabel({
                ...r,
                equipmentName: r.equipmentItemId ? equipmentName.get(r.equipmentItemId) : undefined,
              })}
            </li>
          ))}
        </ul>
      )}

      <DecisionBar
        organizationId={vehicle.organizationId}
        subjectType="VEHICLE"
        subjectId={vehicle.vehicleId}
        subjectName={vehicle.registrationNumber}
        review={review}
        onDone={(message) => {
          setNotice(message);
          reload();
        }}
      />

      <h2>Documents</h2>
      <DocumentsTable
        caption="Vehicle documents"
        documents={data.documents}
        organizationId={vehicle.organizationId}
        canDecide={canDecide}
        onChanged={reload}
        onNotice={setNotice}
      />

      <h2>Equipment checklist</h2>
      <DataTable caption="Required equipment">
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col">Recorded by the partner</th>
          </tr>
        </thead>
        <tbody>
          {data.equipment.length === 0 ? (
            <tr>
              <td colSpan={2}>No equipment is required for this type.</td>
            </tr>
          ) : (
            data.equipment.map((e) => (
              <tr key={e.equipmentItemId}>
                <th scope="row">{e.name}</th>
                <td>{e.isPresent ? 'Present' : 'Not recorded as present'}</td>
              </tr>
            ))
          )}
        </tbody>
      </DataTable>

      <h2>Crew of this organisation</h2>
      <DataTable caption="Crew of this organisation (read only)">
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Review status</th>
          </tr>
        </thead>
        <tbody>
          {data.crew.length === 0 ? (
            <tr>
              <td colSpan={2}>No crew yet.</td>
            </tr>
          ) : (
            data.crew.map((c) => (
              <tr key={c.membershipId}>
                <th scope="row">
                  <Link href={`/admin/crew/${c.membershipId}`}>
                    {c.displayName ?? 'Not named yet'}
                  </Link>
                </th>
                <td>{STAGE_LABEL[c.complianceStatus] ?? c.complianceStatus}</td>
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
