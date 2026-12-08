'use client';

import { Button, DataTable, Notice, StatusBadge, Timeline } from '@bellnova/ui';
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { unwrap } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/auth/session-provider';
import { ErrorNotice } from '@/ui/error-notice';
import { ReasonDialog } from '@/ui/reason-dialog';
import {
  blockerLabel,
  DECISION_LABEL,
  documentLabel,
  formatDate,
  formatDateTime,
  HISTORY_LABEL,
} from './labels';

export type ConsoleDocument = components['schemas']['ConsoleDocument'];
export type ReviewState = components['schemas']['ReviewState'];
export type HistoryEntry = components['schemas']['HistoryEntry'];

// ---------------------------------------------------------------------------------------------
// Paging
// ---------------------------------------------------------------------------------------------

export function Pager({
  page,
  pageSize,
  total,
  noun,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  noun: string;
  onPage: (page: number) => void;
}) {
  return (
    <div className="pager">
      <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </Button>
      <span className="pager-status">
        Page {page} of {Math.max(1, Math.ceil(total / pageSize))} ({total} {noun})
      </span>
      <Button
        variant="secondary"
        size="sm"
        disabled={page * pageSize >= total}
        onClick={() => onPage(page + 1)}
      >
        Next
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Countdown for a revealed number
// ---------------------------------------------------------------------------------------------

/** "Visible for 9:41". Calls `onExpire` once when the time is up so the number is hidden again. */
export function Countdown({ until, onExpire }: { until: string; onExpire: () => void }) {
  const [left, setLeft] = useState(() => Math.max(0, new Date(until).getTime() - Date.now()));
  useEffect(() => {
    const timer = setInterval(() => {
      const remaining = Math.max(0, new Date(until).getTime() - Date.now());
      setLeft(remaining);
      if (remaining === 0) {
        clearInterval(timer);
        onExpire();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [until, onExpire]);
  const seconds = Math.ceil(left / 1000);
  return (
    <small>
      Visible for {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
    </small>
  );
}

// ---------------------------------------------------------------------------------------------
// Documents: masked numbers, evidence, verify / reject, reveal
// ---------------------------------------------------------------------------------------------

const docTone = (s: string) =>
  s === 'VERIFIED' ? 'success' : s === 'REJECTED' ? 'danger' : 'info';
const docText = (s: string) =>
  s === 'VERIFIED' ? 'Verified' : s === 'REJECTED' ? 'Rejected' : 'Waiting for review';

type DocAction = { kind: 'reject' | 'reveal'; doc: ConsoleDocument } | null;

export function DocumentsTable({
  caption,
  documents,
  organizationId,
  canDecide,
  onChanged,
  onNotice,
}: {
  caption: string;
  documents: ConsoleDocument[];
  organizationId: string;
  /** The server said this person may decide on this subject (not a member, holds the permission). */
  canDecide: boolean;
  onChanged: () => void;
  onNotice: (text: string) => void;
}) {
  const { api, can } = useSession();
  const canReveal = can('platform.documents.reveal');
  const [action, setAction] = useState<DocAction>(null);
  const [error, setError] = useState<unknown>(null);
  const [revealedUntil, setRevealedUntil] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  async function verify(doc: ConsoleDocument) {
    setError(null);
    setBusy(doc.id);
    try {
      unwrap(
        await api.POST(
          '/api/v1/organizations/{organizationId}/compliance-documents/{documentId}/verification',
          {
            params: { path: { organizationId, documentId: doc.id } },
            body: { decision: 'VERIFY' },
          },
        ),
      );
      onNotice(`${documentLabel(doc.documentType)} verified.`);
      onChanged();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  async function viewFile(doc: ConsoleDocument, fileId: string) {
    setError(null);
    try {
      const result = await api.GET(
        '/api/v1/organizations/{organizationId}/compliance-documents/{documentId}/files/{fileId}',
        {
          params: { path: { organizationId, documentId: doc.id, fileId } },
          parseAs: 'blob',
        },
      );
      const blob = unwrap(result as { data?: Blob; error?: unknown; response: Response });
      window.open(URL.createObjectURL(blob), '_blank', 'noopener');
    } catch (e) {
      setError(e);
    }
  }

  const expire = useCallback(
    (id: string) => {
      setRevealedUntil((current) => {
        const rest = { ...current };
        delete rest[id];
        return rest;
      });
      onChanged();
    },
    [onChanged],
  );

  return (
    <>
      <ErrorNotice error={error} />
      <DataTable caption={caption}>
        <thead>
          <tr>
            <th scope="col">Document</th>
            <th scope="col">Number</th>
            <th scope="col">Expires</th>
            <th scope="col">Status</th>
            <th scope="col">Evidence</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          {documents.length === 0 ? (
            <tr>
              <td colSpan={6}>No documents uploaded yet.</td>
            </tr>
          ) : (
            documents.map((doc) => {
              const label = documentLabel(doc.documentType);
              const until = revealedUntil[doc.id];
              return (
                <tr key={doc.id}>
                  <th scope="row">
                    {label}
                    {doc.isSensitive ? <small> (sensitive)</small> : null}
                  </th>
                  <td>
                    <span data-testid={`number-${doc.documentType}`}>{doc.documentNumber}</span>
                    {doc.isMasked ? (
                      <>
                        {' '}
                        <small>hidden</small>
                        {canReveal ? (
                          <>
                            {' '}
                            <Button
                              variant="secondary"
                              className="btn-sm"
                              aria-label={`Reveal ${label}`}
                              onClick={() => setAction({ kind: 'reveal', doc })}
                            >
                              Reveal
                            </Button>
                          </>
                        ) : null}
                      </>
                    ) : doc.isSensitive && until ? (
                      <>
                        {' '}
                        <Countdown until={until} onExpire={() => expire(doc.id)} />
                      </>
                    ) : null}
                  </td>
                  <td>{formatDate(doc.expiryDate)}</td>
                  <td>
                    <StatusBadge tone={docTone(doc.verificationStatus)}>
                      {docText(doc.verificationStatus)}
                    </StatusBadge>
                    {doc.rejectionReason ? (
                      <>
                        <br />
                        <small>{doc.rejectionReason}</small>
                      </>
                    ) : null}
                  </td>
                  <td>
                    {doc.files.length === 0 ? (
                      <small>No file</small>
                    ) : (
                      <div className="actions-row">
                        {doc.files.map((f, i) => (
                          <Button
                            key={f.id}
                            variant="secondary"
                            className="btn-sm"
                            aria-label={`View file ${i + 1} of ${label}`}
                            onClick={() => void viewFile(doc, f.id)}
                          >
                            View file {i + 1}
                          </Button>
                        ))}
                      </div>
                    )}
                  </td>
                  <td>
                    {canDecide && doc.verificationStatus === 'PENDING' ? (
                      <div className="actions-row">
                        <Button
                          className="btn-sm"
                          aria-label={`Verify ${label}`}
                          disabled={busy === doc.id}
                          onClick={() => void verify(doc)}
                        >
                          Verify
                        </Button>
                        <Button
                          variant="secondary"
                          className="btn-sm"
                          aria-label={`Reject ${label}`}
                          onClick={() => setAction({ kind: 'reject', doc })}
                        >
                          Reject
                        </Button>
                      </div>
                    ) : (
                      <small>—</small>
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </DataTable>

      {action?.kind === 'reject' ? (
        <ReasonDialog
          open
          danger
          title={`Reject ${documentLabel(action.doc.documentType)}`}
          confirmLabel="Reject document"
          onClose={() => setAction(null)}
          onConfirm={async (reason) => {
            unwrap(
              await api.POST(
                '/api/v1/organizations/{organizationId}/compliance-documents/{documentId}/verification',
                {
                  params: { path: { organizationId, documentId: action.doc.id } },
                  body: { decision: 'REJECT', reason },
                },
              ),
            );
            onNotice(
              `${documentLabel(action.doc.documentType)} rejected. The partner is asked for a new one.`,
            );
            onChanged();
          }}
        >
          <p>The partner sees your reason and uploads a new document.</p>
        </ReasonDialog>
      ) : null}

      {action?.kind === 'reveal' ? (
        <ReasonDialog
          open
          title={`Reveal ${documentLabel(action.doc.documentType)}`}
          confirmLabel="Reveal number"
          onClose={() => setAction(null)}
          onConfirm={async (reason) => {
            const revealed = unwrap(
              await api.POST(
                '/api/v1/organizations/{organizationId}/compliance-documents/{documentId}/reveal',
                {
                  params: { path: { organizationId, documentId: action.doc.id } },
                  body: { reason },
                },
              ),
            );
            setRevealedUntil((current) => ({ ...current, [action.doc.id]: revealed.expiresAt }));
            onNotice('Revealed for a short time. The reveal is recorded in the audit log.');
            onChanged();
          }}
        >
          <p>
            This shows the full number and lets you open the file for a few minutes. Only you see
            it, and the reveal is recorded with your reason.
          </p>
        </ReasonDialog>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Decisions on a partner, vehicle or crew member
// ---------------------------------------------------------------------------------------------

const DECISION_COPY: Record<string, { title: string; confirm: string; body: string }> = {
  APPROVE: {
    title: 'Approve',
    confirm: 'Approve',
    body: 'Everything has been checked. The organisation is told it is approved.',
  },
  RETURN: {
    title: 'Ask for corrections',
    confirm: 'Send back for corrections',
    body: 'It goes back to the partner as a draft with your reason. They fix it and submit again.',
  },
  REJECT: {
    title: 'Reject',
    confirm: 'Reject',
    body: 'Rejecting is final. A rejected record is not reviewed again.',
  },
  SUSPEND: {
    title: 'Suspend',
    confirm: 'Suspend',
    body: 'Suspending blocks it from taking bookings until it is reinstated.',
  },
  REINSTATE: {
    title: 'Reinstate',
    confirm: 'Reinstate',
    body: 'It returns to review and must be approved again.',
  },
};

type Decision = 'APPROVE' | 'RETURN' | 'REJECT' | 'SUSPEND' | 'REINSTATE';

export function DecisionBar({
  organizationId,
  subjectType,
  subjectId,
  subjectName,
  review,
  onDone,
  children,
}: {
  organizationId: string;
  subjectType: 'PARTNER' | 'VEHICLE' | 'CREW';
  subjectId: string;
  subjectName: string;
  review: ReviewState;
  onDone: (message: string) => void;
  children?: ReactNode;
}) {
  const { api } = useSession();
  const [deciding, setDeciding] = useState<Decision | null>(null);
  const approveListed = review.allowedDecisions.includes('APPROVE');
  const copy = deciding ? DECISION_COPY[deciding] : undefined;

  return (
    <>
      {review.conflictOfInterest ? (
        <Notice kind="warning" role="status">
          You belong to this organisation, so you cannot review it. Another reviewer must decide.
        </Notice>
      ) : null}
      {!approveListed && review.approvalBlockers.length > 0 && !review.conflictOfInterest ? (
        <Notice kind="info" role="status">
          <strong>Approval waits on:</strong>
          <ul>
            {review.approvalBlockers.map((b) => (
              <li key={b}>{blockerLabel(b)}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      <div className="actions-row" role="group" aria-label={`Decisions for ${subjectName}`}>
        {children}
        {review.allowedDecisions.map((decision) => (
          <Button
            key={decision}
            variant={decision === 'APPROVE' ? 'primary' : 'secondary'}
            onClick={() => setDeciding(decision as Decision)}
          >
            {DECISION_LABEL[decision] ?? decision}
          </Button>
        ))}
      </div>
      {deciding && copy ? (
        <ReasonDialog
          open
          danger={deciding === 'REJECT' || deciding === 'SUSPEND'}
          title={`${copy.title}: ${subjectName}`}
          confirmLabel={copy.confirm}
          onClose={() => setDeciding(null)}
          onConfirm={async (reason) => {
            unwrap(
              await api.POST('/api/v1/organizations/{organizationId}/compliance/reviews', {
                params: { path: { organizationId } },
                body: { subjectType, subjectId, decision: deciding, reason },
              }),
            );
            onDone(`${subjectName}: ${copy.title.toLowerCase()} saved.`);
          }}
        >
          <p>{copy.body}</p>
        </ReasonDialog>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// History and facts
// ---------------------------------------------------------------------------------------------

export function HistoryList({ entries }: { entries: HistoryEntry[] }) {
  if (entries.length === 0) return <p>No decisions have been recorded yet.</p>;
  const oldestFirst = [...entries].reverse();
  return (
    <Timeline
      label="Status history"
      items={oldestFirst.map((h, i) => ({
        id: `${h.at}-${i}`,
        title: HISTORY_LABEL[h.action] ?? h.action,
        time: formatDateTime(h.at),
        dateTime: h.at,
        detail: h.reason ?? undefined,
      }))}
    />
  );
}

/** A plain two-column list of facts. */
export function Facts({ items }: { items: { term: string; description: ReactNode }[] }) {
  return (
    <dl className="desc-list">
      {items.map((item) => (
        <div key={item.term} style={{ display: 'contents' }}>
          <dt>{item.term}</dt>
          <dd>{item.description}</dd>
        </div>
      ))}
    </dl>
  );
}
