import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/errors';
import { ApiErrorPanel, describeError } from './api-error-panel';

describe('ApiErrorPanel', () => {
  it('explains a 403 as "not permitted" and shows the reference', () => {
    render(
      <ApiErrorPanel
        error={
          new ApiError(403, {
            statusCode: 403,
            error: 'FORBIDDEN',
            message: 'Forbidden',
            correlationId: 'ref-9',
          })
        }
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Not permitted');
    expect(alert).toHaveTextContent('ref-9');
  });

  it('does not call a rejected sign-in code a signed-out session', () => {
    const d = describeError(new ApiError(401, { message: 'Invalid or expired code' }), {
      signingIn: true,
    });
    expect(d.title).toBe('Could not sign in');
    expect(d.body).toBe('Invalid or expired code');
    expect(describeError(new ApiError(401, { message: 'x' })).title).toBe('Signed out');
  });

  it('keeps server-side failures generic', () => {
    const d = describeError(new ApiError(500, { message: 'Internal secret detail' }));
    expect(d.title).toMatch(/something went wrong/i);
    expect(d.body).not.toMatch(/secret/);
  });

  it('shows the backend message for a rejected request', () => {
    expect(describeError(new ApiError(409, { message: 'Already claimed' })).body).toBe(
      'Already claimed',
    );
  });

  it('says the server is unreachable for network errors', () => {
    expect(describeError(new TypeError('Failed to fetch')).title).toMatch(/cannot reach/i);
  });
});
