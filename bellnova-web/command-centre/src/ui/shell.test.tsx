import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConsoleGuard, RequirePermission } from '@/auth/guards';
import type { Me } from '@/auth/permissions';
import { Shell } from './shell';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  usePathname: () => '/',
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

type MockState =
  | { status: 'loading' }
  | { status: 'anonymous'; reason?: 'expired' }
  | { status: 'authenticated'; me: Me };
let mockState: MockState;
const signOut = vi.fn();

vi.mock('@/auth/session-provider', () => ({
  useSession: () => ({
    state: mockState,
    signOut,
    can: (p: string) =>
      mockState.status === 'authenticated' && mockState.me.platformPermissions.includes(p),
  }),
}));

const me = (platformPermissions: string[]): Me => ({
  id: 'u1',
  phone: '+919999900001',
  displayName: 'Demo Dispatcher',
  memberships: [],
  platformPermissions,
  mfa: { required: false, enrolled: false, backupCodesRemaining: 0, resetRequired: false },
});

beforeEach(() => {
  replace.mockClear();
  signOut.mockClear();
});

describe('console guard and shell', () => {
  it('sends a signed-out visitor to the login page', () => {
    mockState = { status: 'anonymous' };
    render(<ConsoleGuard>secret</ConsoleGuard>);
    expect(replace).toHaveBeenCalledWith('/login');
    expect(screen.queryByText('secret')).not.toBeInTheDocument();
  });

  it('tells the visitor the session ended when it expired', () => {
    mockState = { status: 'anonymous', reason: 'expired' };
    render(<ConsoleGuard>secret</ConsoleGuard>);
    expect(replace).toHaveBeenCalledWith('/login?reason=expired');
  });

  it('explains to a signed-in person with no console permission why they see nothing', () => {
    mockState = { status: 'authenticated', me: me([]) };
    render(<ConsoleGuard>secret</ConsoleGuard>);
    expect(screen.getByRole('heading', { name: /no access to the command centre/i })).toBeVisible();
    expect(screen.queryByText('secret')).not.toBeInTheDocument();
  });

  it('shows the console to a person with a console permission', () => {
    mockState = { status: 'authenticated', me: me(['platform.dispatch.read']) };
    render(<ConsoleGuard>secret</ConsoleGuard>);
    expect(screen.getByText('secret')).toBeInTheDocument();
  });

  it('lists only the navigation the permissions allow, with a skip link and one main landmark', () => {
    mockState = { status: 'authenticated', me: me(['platform.incidents.read']) };
    render(
      <Shell>
        <p>page</p>
      </Shell>,
    );
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(nav).toHaveTextContent('Escalations');
    expect(nav).not.toHaveTextContent('Dispatch');
    expect(nav).not.toHaveTextContent('Audit');
    expect(screen.getByRole('link', { name: /skip to main content/i })).toBeInTheDocument();
    expect(screen.getAllByRole('main')).toHaveLength(1);
  });

  it('signs out from the shell', async () => {
    mockState = { status: 'authenticated', me: me(['platform.dispatch.read']) };
    render(<Shell>x</Shell>);
    screen.getByRole('button', { name: 'Sign out' }).click();
    expect(signOut).toHaveBeenCalled();
  });

  it('blocks a screen the person has no permission for, even by direct URL', () => {
    mockState = { status: 'authenticated', me: me(['platform.dispatch.read']) };
    render(
      <RequirePermission permission="platform.audit.read" title="Audit">
        <p>audit data</p>
      </RequirePermission>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Not permitted');
    expect(screen.getByRole('heading', { level: 1, name: 'Audit' })).toBeVisible();
    expect(screen.queryByText('audit data')).not.toBeInTheDocument();
  });
});
