import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoginForm } from './login-form';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function mockFetch(routes: Record<string, (init?: RequestInit) => Response>) {
  const fn = vi.fn(async (...args: [string, RequestInit?]) => {
    const url = args[0];
    const route = routes[url];
    if (!route) throw new Error(`unexpected call to ${url}`);
    return route(args[1]);
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

describe('LoginForm', () => {
  it('rejects an obviously wrong number without calling the server', async () => {
    const fetchFn = mockFetch({});
    render(<LoginForm onAuthenticated={vi.fn()} />);
    await userEvent.type(screen.getByLabelText('Mobile number'), '12345');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(screen.getByText(/country code/i)).toBeInTheDocument();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('walks through phone, code and sign-in, handing over only the access token', async () => {
    const onAuthenticated = vi.fn();
    const fetchFn = mockFetch({
      '/session/otp-request': () =>
        jsonResponse({ message: 'sent', expiresInSeconds: 300, resendAvailableInSeconds: 30 }, 202),
      '/session/verify': () =>
        jsonResponse({ status: 'authenticated', accessToken: 'tok', expiresInSeconds: 900 }),
    });
    render(<LoginForm onAuthenticated={onAuthenticated} />);

    await userEvent.type(screen.getByLabelText('Mobile number'), '+91 99999 00001');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));

    const code = await screen.findByLabelText('One-time code');
    await userEvent.type(code, '246810');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() =>
      expect(onAuthenticated).toHaveBeenCalledWith({ accessToken: 'tok', expiresInSeconds: 900 }),
    );
    const verifyCall = fetchFn.mock.calls.find((c) => c[0] === '/session/verify');
    expect(JSON.parse(String((verifyCall?.[1] as RequestInit).body))).toEqual({
      phone: '+919999900001',
      code: '246810',
    });
  });

  it('shows the backend message and reference when the code is wrong', async () => {
    mockFetch({
      '/session/otp-request': () =>
        jsonResponse({ message: 'sent', expiresInSeconds: 300, resendAvailableInSeconds: 30 }, 202),
      '/session/verify': () =>
        jsonResponse(
          {
            statusCode: 401,
            error: 'UNAUTHORIZED',
            message: 'Invalid or expired code',
            correlationId: 'corr-1',
          },
          401,
        ),
    });
    render(<LoginForm onAuthenticated={vi.fn()} />);
    await userEvent.type(screen.getByLabelText('Mobile number'), '+919999900001');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await userEvent.type(await screen.findByLabelText('One-time code'), '000000');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not sign in');
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid or expired code');
    expect(screen.getByRole('alert')).toHaveTextContent('corr-1');
  });

  it('lets the person go back and use a different number', async () => {
    mockFetch({
      '/session/otp-request': () =>
        jsonResponse({ message: 'sent', expiresInSeconds: 300, resendAvailableInSeconds: 30 }, 202),
    });
    render(<LoginForm onAuthenticated={vi.fn()} />);
    await userEvent.type(screen.getByLabelText('Mobile number'), '+919999900001');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Use a different number' }));
    expect(screen.getByLabelText('Mobile number')).toBeInTheDocument();
  });

  it('asks for the authenticator code when the backend wants a second factor, then signs in (ADR-004)', async () => {
    const onAuthenticated = vi.fn();
    mockFetch({
      '/session/otp-request': () =>
        jsonResponse({ message: 'sent', expiresInSeconds: 300, resendAvailableInSeconds: 30 }, 202),
      '/session/verify': (init) => {
        const body = JSON.parse(String(init?.body)) as { step?: string; code?: string };
        return body.step === 'mfa'
          ? jsonResponse({ status: 'authenticated', accessToken: 'tok', expiresInSeconds: 900 })
          : jsonResponse({
              status: 'second_factor_required',
              challengeId: 'c1',
              enrolmentRequired: false,
              enrolmentReason: null,
            });
      },
    });
    render(<LoginForm onAuthenticated={onAuthenticated} />);
    await userEvent.type(screen.getByLabelText('Mobile number'), '+919999900001');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await userEvent.type(await screen.findByLabelText('One-time code'), '246810');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(onAuthenticated).not.toHaveBeenCalled();
    await userEvent.type(await screen.findByLabelText('Verification code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await vi.waitFor(() =>
      expect(onAuthenticated).toHaveBeenCalledWith({ accessToken: 'tok', expiresInSeconds: 900 }),
    );
  });

  it('points to the Admin console when two-step still has to be set up', async () => {
    const onAuthenticated = vi.fn();
    mockFetch({
      '/session/otp-request': () =>
        jsonResponse({ message: 'sent', expiresInSeconds: 300, resendAvailableInSeconds: 30 }, 202),
      '/session/verify': () =>
        jsonResponse({
          status: 'second_factor_required',
          challengeId: 'c1',
          enrolmentRequired: true,
          enrolmentReason: 'FIRST_TIME',
        }),
    });
    render(<LoginForm onAuthenticated={onAuthenticated} />);
    await userEvent.type(screen.getByLabelText('Mobile number'), '+919999900001');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await userEvent.type(await screen.findByLabelText('One-time code'), '246810');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText(/set it up once in the admin/i)).toBeInTheDocument();
    expect(onAuthenticated).not.toHaveBeenCalled();
  });
});
