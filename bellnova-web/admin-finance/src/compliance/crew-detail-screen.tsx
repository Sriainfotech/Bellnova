'use client';

import { Notice, StatusBadge } from '@bellnova/ui';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useState } from 'react';
import { unwrap } from '@/api/errors';
import { useSession } from '@/auth/session-provider';
import { ErrorNotice } from '@/ui/error-notice';
import { useResource } from '@/ui/use-resource';
import { STAGE_LABEL, stageTone } from './labels';
import { DecisionBar, DocumentsTable, Facts, HistoryList } from './parts';

/** A-05.2: one crew member's credentials (sensitive numbers masked until revealed) and the decision. */
export function CrewDetailScreen() {
  const { membershipId } = useParams<{ membershipId: string }>();
  const { api, can } = useSession();
  const [notice, setNotice] = useState<string | null>(null);

  const fetchDetail = useCallback(
    async () =>
      unwrap(
        await api.GET('/api/v1/compliance/crew/{membershipId}', {
          params: { path: { membershipId } },
        }),
      ),
    [api, membershipId],
  );
  const { data, error, reload } = useResource(fetchDetail);

  if (!data) {
    return (
      <>
        <ErrorNotice error={error} />
        {error ? (
          <p>
            <Link href="/admin/crew">Back to driver and crew compliance</Link>
          </p>
        ) : (
          <p role="status">Loading the crew member…</p>
        )}
      </>
    );
  }
  const { member, review } = data;
  const name = member.displayName ?? 'This crew member';
  const canDecide = can('platform.compliance.review') && !review.conflictOfInterest;

  return (
    <>
      <p>
        <Link href="/admin/crew">Back to driver and crew compliance</Link>
      </p>
      <h2>
        {name}{' '}
        <StatusBadge tone={stageTone(review.status)}>
          {STAGE_LABEL[review.status] ?? review.status}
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
              <Link href={`/admin/partners/${member.organizationId}`}>
                {member.organizationName}
              </Link>
            ),
          },
          { term: 'Mobile', description: member.phone },
          { term: 'Membership', description: member.membershipStatus.toLowerCase() },
          ...(member.statusReason
            ? [{ term: 'Latest reason', description: member.statusReason }]
            : []),
        ]}
      />
      <DecisionBar
        organizationId={member.organizationId}
        subjectType="CREW"
        subjectId={member.membershipId}
        subjectName={name}
        review={review}
        onDone={(message) => {
          setNotice(message);
          reload();
        }}
      />

      <h2>Credentials</h2>
      <p>
        Sensitive numbers stay hidden. Reveal one only when you need it: you give a reason, it is
        shown to you for a few minutes, and the reveal is recorded.
      </p>
      <DocumentsTable
        caption="Credentials"
        documents={data.credentials}
        organizationId={member.organizationId}
        canDecide={canDecide}
        onChanged={reload}
        onNotice={setNotice}
      />

      <h2>History</h2>
      <HistoryList entries={data.history} />
    </>
  );
}
