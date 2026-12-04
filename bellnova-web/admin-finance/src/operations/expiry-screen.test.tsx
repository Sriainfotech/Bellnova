import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpiryScreen } from './expiry-screen';

const held = new Set<string>();
const get = vi.fn();
const post = vi.fn();

const session = { api: { GET: get, POST: post }, can: (p: string) => held.has(p) };

vi.mock('@/auth/session-provider', () => ({
  useSession: () => session,
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const ok = (data: unknown) => ({ data, response: { ok: true, status: 200 } });

const item = (id: string, daysRemaining: number, subjectType = 'VEHICLE') => ({
  documentId: id,
  organizationId: 'org-1',
  organizationName: 'ABC Ambulance Services',
  subjectType,
  subjectId: `subject-${id}`,
  documentType: 'VEHICLE_INSURANCE',
  expiryDate: '2026-12-31',
  daysRemaining,
});

function serve() {
  get.mockImplementation((path: string) => {
    if (path === '/api/v1/compliance/expiring')
      return Promise.resolve(
        ok([item('a', -3), item('b', 0), item('c', 7), item('d', 8), item('e', 20, 'CREW')]),
      );
    if (path === '/api/v1/compliance/renewals')
      return Promise.resolve(
        ok([
          {
            documentId: 'r1',
            organizationId: 'org-1',
            organizationName: 'ABC Ambulance Services',
            subjectType: 'VEHICLE',
            subjectId: 'veh-1',
            documentType: 'VEHICLE_INSURANCE',
            currentExpiry: '2026-12-20',
            renewalExpiry: '2027-12-20',
            submittedAt: '2026-12-01T10:00:00Z',
          },
        ]),
      );
    if (path === '/api/v1/compliance/expiry-sweep/runs')
      return Promise.resolve(
        ok([
          {
            id: 'run-1',
            jobKey: 'compliance.expiry-sweep',
            trigger: 'MANUAL',
            outcome: 'COMPLETED',
            startedAt: '2026-12-03T10:00:00Z',
            finishedAt: '2026-12-03T10:00:01Z',
            summary: {},
          },
        ]),
      );
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
}

const stat = (label: string) => screen.getByText(label, { exact: true }).closest('div')!;

describe('A-06 expiry and renewals', () => {
  beforeEach(() => {
    held.clear();
    get.mockReset();
    post.mockReset();
    serve();
  });

  it('counts documents in the right groups and lists renewals with links to the item', async () => {
    render(<ExpiryScreen />);
    await screen.findByRole('table', {
      name: 'Renewal documents with the dates they would extend',
    });

    expect(within(stat('Expired')).getByText('1')).toBeInTheDocument();
    expect(within(stat('Within 7 days')).getByText('2')).toBeInTheDocument(); // today and day 7
    expect(within(stat('Within 15 days')).getByText('1')).toBeInTheDocument();
    expect(within(stat('Within 30 days')).getByText('1')).toBeInTheDocument();
    expect(within(stat('Renewals to review')).getByText('1')).toBeInTheDocument();

    const renewals = screen.getByRole('table', {
      name: 'Renewal documents with the dates they would extend',
    });
    expect(within(renewals).getByRole('link', { name: 'Review vehicle' })).toHaveAttribute(
      'href',
      '/admin/vehicles/veh-1',
    );

    const list = screen.getByRole('table', {
      name: 'Documents that expire within 30 days or have expired',
    });
    expect(within(list).getByText('Expired 3 days ago')).toBeInTheDocument();
    expect(within(list).getByText('Expires today')).toBeInTheDocument();
    expect(within(list).getByRole('link', { name: 'Crew member' })).toHaveAttribute(
      'href',
      '/admin/crew/subject-e',
    );
  });

  it('offers the nightly check only to reviewers and says what happened', async () => {
    render(<ExpiryScreen />);
    await screen.findByText('Renewals to review');
    expect(screen.queryByRole('button', { name: 'Run nightly expiry check' })).toBeNull();
  });

  it('runs the check, reports newly expired items and reloads the list', async () => {
    held.add('platform.compliance.review');
    post.mockResolvedValue(
      ok({
        today: '2026-12-04',
        skipped: false,
        expired: [{ subjectType: 'VEHICLE', subjectId: 'v', organizationId: 'org-1' }],
        run: {},
      }),
    );
    render(<ExpiryScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Run nightly expiry check' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/v1/compliance/expiry-sweep'));
    expect(await screen.findByText(/1 item marked expired/)).toBeInTheDocument();
    await waitFor(() =>
      expect(
        get.mock.calls.filter(([path]) => path === '/api/v1/compliance/expiring'),
      ).toHaveLength(2),
    );
  });

  it('says plainly when the check was skipped because another run holds the lock', async () => {
    held.add('platform.compliance.review');
    post.mockResolvedValue(ok({ today: '2026-12-04', skipped: true, expired: [], run: {} }));
    render(<ExpiryScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Run nightly expiry check' }));
    expect(await screen.findByText(/another run is in progress/)).toBeInTheDocument();
  });
});
