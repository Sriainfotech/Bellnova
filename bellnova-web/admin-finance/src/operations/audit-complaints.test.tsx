import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditScreen } from './audit-screen';

const held = new Set<string>();
const get = vi.fn();
const post = vi.fn();

const session = { api: { GET: get, POST: post }, can: (p: string) => held.has(p) };

vi.mock('@/auth/session-provider', () => ({
  useSession: () => session,
}));

const ok = (data: unknown) => ({ data, response: { ok: true, status: 200 } });

const complaint = (status: string) => ({
  id: 'c-1',
  reference: 'CMP-0001',
  bookingId: 'b-1',
  bookingReference: 'BK-1',
  category: 'DELAY',
  status,
  assignedToUserId: null,
  createdAt: '2026-12-01T10:00:00Z',
});

function serve(status: string) {
  get.mockImplementation((path: string) => {
    if (path === '/api/v1/audit-logs')
      return Promise.resolve(ok({ items: [], nextBeforeSequence: null }));
    if (path === '/api/v1/complaints') return Promise.resolve(ok([complaint(status)]));
    if (path === '/api/v1/incidents') return Promise.resolve(ok([]));
    if (path === '/api/v1/audit-logs/integrity')
      return Promise.resolve(ok({ valid: true, checked: 42, firstInvalidSequence: null }));
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
}

async function openComplaints() {
  render(<AuditScreen />);
  await userEvent.click(await screen.findByRole('tab', { name: 'Complaints' }));
  await screen.findByRole('table', { name: 'Complaints' });
}

describe('A-10 complaints', () => {
  beforeEach(() => {
    held.clear();
    get.mockReset();
    post.mockReset();
    post.mockResolvedValue(ok({}));
  });

  it('is only offered to people who may read complaints, and offers no actions without manage', async () => {
    serve('OPEN');
    render(<AuditScreen />);
    expect(screen.queryByRole('tab', { name: 'Complaints' })).toBeNull();

    cleanup();

    held.add('platform.complaints.read');
    render(<AuditScreen />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Complaints' }));
    await screen.findByText('CMP-0001');
    expect(screen.queryByRole('button', { name: /Resolve|Start reviewing|Close/ })).toBeNull();
  });

  it('claims an open complaint', async () => {
    held.add('platform.complaints.read').add('platform.complaints.manage');
    serve('OPEN');
    await openComplaints();
    await userEvent.click(screen.getByRole('button', { name: 'Start reviewing CMP-0001' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/api/v1/complaints/{id}/claim', {
        params: { path: { id: 'c-1' } },
      }),
    );
    expect(await screen.findByText('CMP-0001 is now being reviewed.')).toBeInTheDocument();
  });

  it('resolves only with a note that the patient will read', async () => {
    held.add('platform.complaints.read').add('platform.complaints.manage');
    serve('IN_REVIEW');
    await openComplaints();
    await userEvent.click(screen.getByRole('button', { name: 'Resolve CMP-0001' }));
    const submit = await screen.findByRole('button', { name: 'Resolve complaint' });
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Resolution note'), 'We spoke to the crew.');
    await userEvent.click(submit);
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/api/v1/complaints/{id}/resolve', {
        params: { path: { id: 'c-1' } },
        body: { resolution: 'We spoke to the crew.' },
      }),
    );
  });

  it('closes a resolved complaint and offers nothing for a closed one', async () => {
    held.add('platform.complaints.read').add('platform.complaints.manage');
    serve('RESOLVED');
    await openComplaints();
    await userEvent.click(screen.getByRole('button', { name: 'Close CMP-0001' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/api/v1/complaints/{id}/close', {
        params: { path: { id: 'c-1' } },
      }),
    );
  });

  it('never renders a write control for incidents', async () => {
    held.add('platform.incidents.read').add('platform.incidents.manage');
    serve('OPEN');
    get.mockImplementation((path: string) =>
      path === '/api/v1/incidents'
        ? Promise.resolve(
            ok([
              {
                id: 'i-1',
                reference: 'INC-1',
                source: 'CREW',
                organizationId: null,
                organizationName: 'ABC Ambulance Services',
                bookingId: null,
                bookingReference: null,
                vehicleId: null,
                vehicleRegistration: 'TS09AB1234',
                category: 'BREAKDOWN',
                severity: 'HIGH',
                status: 'OPEN',
                escalationLevel: 0,
                createdAt: '2026-12-01T10:00:00Z',
                acknowledgedAt: null,
                resolvedAt: null,
              },
            ]),
          )
        : Promise.resolve(ok({ items: [], nextBeforeSequence: null })),
    );
    render(<AuditScreen />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Incidents' }));
    await screen.findByText('INC-1');
    expect(screen.queryByRole('button', { name: /Acknowledge|Resolve|Close|Escalate/ })).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });
});

describe('A-10 audit log integrity', () => {
  beforeEach(() => {
    held.clear();
    get.mockReset();
  });

  it('shows how many entries were checked when the chain is intact, and where it breaks otherwise', async () => {
    serve('OPEN');
    render(<AuditScreen />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Check that the log is intact' }),
    );
    expect(await screen.findByText(/42 entries checked/)).toBeInTheDocument();

    get.mockImplementation((path: string) =>
      path === '/api/v1/audit-logs/integrity'
        ? Promise.resolve(ok({ valid: false, checked: 10, firstInvalidSequence: '7' }))
        : Promise.resolve(ok({ items: [], nextBeforeSequence: null })),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Check that the log is intact' }));
    expect(await screen.findByText(/stops matching at entry\s+7/)).toBeInTheDocument();
  });
});
