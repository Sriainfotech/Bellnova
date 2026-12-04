import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DecisionBar, DocumentsTable, type ConsoleDocument, type ReviewState } from './parts';

const held = new Set<string>();
const post = vi.fn();
const get = vi.fn();

vi.mock('@/auth/session-provider', () => ({
  useSession: () => ({ api: { POST: post, GET: get }, can: (p: string) => held.has(p) }),
}));

const ok = (data: unknown = {}) => ({ data, response: { ok: true, status: 200 } });

const doc = (overrides: Partial<ConsoleDocument> = {}): ConsoleDocument => ({
  id: 'doc-1',
  organizationId: 'org-1',
  subjectType: 'CREW',
  subjectId: 'crew-1',
  documentType: 'GOVERNMENT_ID',
  documentNumber: '••••9876',
  isSensitive: true,
  isMasked: true,
  issuingAuthority: null,
  issueDate: null,
  expiryDate: null,
  verificationStatus: 'PENDING',
  verifiedByUserId: null,
  verifiedAt: null,
  rejectionReason: null,
  files: [
    {
      id: 'file-1',
      contentType: 'application/pdf',
      sizeBytes: 10,
      sha256: 'x',
      uploadedAt: '2026-12-01T00:00:00Z',
    },
  ],
  createdAt: '2026-12-01T00:00:00Z',
  ...overrides,
});

const review = (overrides: Partial<ReviewState> = {}): ReviewState => ({
  status: 'PENDING',
  allowedDecisions: ['APPROVE', 'RETURN', 'REJECT', 'SUSPEND'],
  approvalBlockers: [],
  conflictOfInterest: false,
  ...overrides,
});

beforeEach(() => {
  held.clear();
  post.mockReset();
  get.mockReset();
  post.mockResolvedValue(ok());
});

describe('DocumentsTable', () => {
  const renderTable = (documents: ConsoleDocument[], canDecide = true) => {
    const onChanged = vi.fn();
    const onNotice = vi.fn();
    render(
      <DocumentsTable
        caption="Credentials"
        documents={documents}
        organizationId="org-1"
        canDecide={canDecide}
        onChanged={onChanged}
        onNotice={onNotice}
      />,
    );
    return { onChanged, onNotice };
  };

  it('shows a masked number as it came from the server, marked hidden, and never the full number', () => {
    renderTable([doc()]);
    expect(screen.getByTestId('number-GOVERNMENT_ID')).toHaveTextContent('••••9876');
    expect(screen.getByText('hidden')).toBeInTheDocument();
    expect(screen.getByText(/\(sensitive\)/)).toBeInTheDocument();
  });

  it('offers Reveal only to people who hold the reveal permission', () => {
    renderTable([doc()]);
    expect(screen.queryByRole('button', { name: 'Reveal Government ID' })).toBeNull();
  });

  it('reveals with a reason, tells the person, and starts a countdown', async () => {
    held.add('platform.documents.reveal');
    const user = userEvent.setup();
    post.mockResolvedValue(
      ok({ documentNumber: 'GOV-9876', expiresAt: new Date(Date.now() + 120_000).toISOString() }),
    );
    const { onChanged, onNotice } = renderTable([doc()]);
    await user.click(screen.getByRole('button', { name: 'Reveal Government ID' }));
    const dialog = screen.getByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Reveal number' });
    expect(confirm).toBeDisabled(); // no reason yet
    await user.type(within(dialog).getByLabelText('Reason'), 'Matching the ID to the licence');
    await user.click(confirm);
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]?.[0]).toBe(
      '/api/v1/organizations/{organizationId}/compliance-documents/{documentId}/reveal',
    );
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      body: { reason: 'Matching the ID to the licence' },
    });
    expect(onNotice).toHaveBeenCalledWith(expect.stringContaining('audit log'));
    expect(onChanged).toHaveBeenCalled();
  });

  it('shows the countdown for a number that is currently revealed', async () => {
    held.add('platform.documents.reveal');
    const user = userEvent.setup();
    post.mockResolvedValue(
      ok({ documentNumber: 'GOV-9876', expiresAt: new Date(Date.now() + 120_000).toISOString() }),
    );
    // After the reveal the parent reloads and the server returns the unmasked document.
    const { rerender } = render(
      <DocumentsTable
        caption="Credentials"
        documents={[doc()]}
        organizationId="org-1"
        canDecide
        onChanged={() => undefined}
        onNotice={() => undefined}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Reveal Government ID' }));
    await user.type(screen.getByLabelText('Reason'), 'Checking the number');
    await user.click(screen.getByRole('button', { name: 'Reveal number' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    rerender(
      <DocumentsTable
        caption="Credentials"
        documents={[doc({ documentNumber: 'GOV-9876', isMasked: false })]}
        organizationId="org-1"
        canDecide
        onChanged={() => undefined}
        onNotice={() => undefined}
      />,
    );
    expect(screen.getByTestId('number-GOVERNMENT_ID')).toHaveTextContent('GOV-9876');
    expect(screen.getByText(/Visible for 1:5\d|Visible for 2:00/)).toBeInTheDocument();
  });

  it('verifies a pending document without asking for a reason', async () => {
    const user = userEvent.setup();
    const { onNotice } = renderTable([doc({ isMasked: false, isSensitive: false })]);
    await user.click(screen.getByRole('button', { name: 'Verify Government ID' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]?.[1]).toMatchObject({ body: { decision: 'VERIFY' } });
    expect(onNotice).toHaveBeenCalledWith('Government ID verified.');
  });

  it('asks for a reason to reject', async () => {
    const user = userEvent.setup();
    renderTable([doc({ isMasked: false, isSensitive: false })]);
    await user.click(screen.getByRole('button', { name: 'Reject Government ID' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Reject document' })).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Reason'), 'Photo is unreadable');
    await user.click(within(dialog).getByRole('button', { name: 'Reject document' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      body: { decision: 'REJECT', reason: 'Photo is unreadable' },
    });
  });

  it('shows no decision buttons when the server did not allow a decision', () => {
    renderTable([doc({ isMasked: false, isSensitive: false })], false);
    expect(screen.queryByRole('button', { name: /Verify/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Reject/ })).toBeNull();
  });

  it('says so when the server refuses a locked file (423)', async () => {
    const user = userEvent.setup();
    get.mockResolvedValue({
      error: { statusCode: 423, error: 'LOCKED', message: 'Reveal this document first' },
      response: { ok: false, status: 423 },
    });
    renderTable([doc()]);
    await user.click(screen.getByRole('button', { name: 'View file 1 of Government ID' }));
    expect(await screen.findByText(/Reveal this document first/)).toBeInTheDocument();
  });
});

describe('DecisionBar', () => {
  const renderBar = (state: ReviewState) => {
    const onDone = vi.fn();
    render(
      <DecisionBar
        organizationId="org-1"
        subjectType="PARTNER"
        subjectId="org-1"
        subjectName="ABC Ambulance"
        review={state}
        onDone={onDone}
      />,
    );
    return { onDone };
  };

  it('offers exactly the decisions the server allows', () => {
    renderBar(review({ allowedDecisions: ['RETURN', 'REJECT'] }));
    expect(screen.getByRole('button', { name: 'Ask for corrections' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Suspend' })).toBeNull();
  });

  it('explains what approval waits on, in the document names', () => {
    renderBar(
      review({
        allowedDecisions: ['RETURN', 'REJECT'],
        approvalBlockers: ['PARTNER_GST: submitted document is not verified'],
      }),
    );
    expect(screen.getByText('Approval waits on:')).toBeInTheDocument();
    expect(
      screen.getByText('GST registration: submitted document is not verified'),
    ).toBeInTheDocument();
  });

  it('says plainly that a member of the organisation cannot review it', () => {
    renderBar(review({ allowedDecisions: [], conflictOfInterest: true }));
    expect(screen.getByText(/you cannot review it/i)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('sends the decision with the reason and the subject, then reports it', async () => {
    const user = userEvent.setup();
    const { onDone } = renderBar(review());
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Reason'), 'All documents verified');
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(post.mock.calls[0]?.[0]).toBe(
      '/api/v1/organizations/{organizationId}/compliance/reviews',
    );
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      params: { path: { organizationId: 'org-1' } },
      body: {
        subjectType: 'PARTNER',
        subjectId: 'org-1',
        decision: 'APPROVE',
        reason: 'All documents verified',
      },
    });
  });

  it('keeps the dialog open and shows the server message when the decision is refused', async () => {
    const user = userEvent.setup();
    post.mockResolvedValue({
      error: {
        statusCode: 400,
        error: 'BAD_REQUEST',
        message: 'Requirements not met for approval',
      },
      response: { ok: false, status: 400 },
    });
    const { onDone } = renderBar(review());
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Reason'), 'Looks fine');
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));
    expect(
      await within(dialog).findByText(/Requirements not met for approval/),
    ).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });
});
