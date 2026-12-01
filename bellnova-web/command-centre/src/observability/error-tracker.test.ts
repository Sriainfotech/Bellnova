import { describe, expect, it, vi } from 'vitest';
import {
  buildReport,
  captureBackendFailure,
  captureException,
  createDevErrorTracker,
  getErrorTracker,
  parseStackFrames,
  routeName,
  setErrorTracker,
  type ErrorReport,
} from './error-tracker';

const ALLOWED_KEYS = ['errorType', 'route', 'requestId', 'statusCode', 'stackFrames'];

function recordReports() {
  const reports: ErrorReport[] = [];
  const previous = getErrorTracker();
  setErrorTracker({ name: 'spy', isStandIn: false, capture: (r) => reports.push(r) });
  return { reports, restore: () => setErrorTracker(previous) };
}

describe('error tracker allowlist', () => {
  it('a patient reference and an address inside an error never reach the adapter', () => {
    const { reports, restore } = recordReports();
    try {
      // Patient reference and address appear in the message, a custom field, the cause and the stack.
      const error = Object.assign(
        new Error('Booking BN-7F3K9 failed: pickup at 14 Park Street, Kolkata 700016'),
        {
          patientReference: 'BN-7F3K9',
          address: '14 Park Street, Kolkata 700016',
          cause: new Error('phone +919999900001 patient Asha'),
        },
      );
      error.stack =
        'Error: Booking BN-7F3K9 failed: pickup at 14 Park Street, Kolkata 700016\n' +
        '    at loadBooking (http://localhost:3002/_next/static/chunks/app.js?ref=BN-7F3K9&addr=14+Park+Street:10:20)';
      captureException(error, {
        route: '/dispatch/BN-7F3K9?address=14%20Park%20Street#frag',
        requestId: 'req-12345678',
        statusCode: 500,
        // A caller that tries to add free text anyway: it must be dropped.
        ...({ message: '14 Park Street', patientReference: 'BN-7F3K9' } as object),
      });
    } finally {
      restore();
    }
    const wire = JSON.stringify(reports);
    for (const secret of [
      'BN-7F3K9',
      'Park Street',
      'Kolkata',
      '700016',
      '9999900001',
      'Asha',
      'address=',
      'ref=',
      'frag',
    ]) {
      expect(wire).not.toContain(secret);
    }
    expect(reports).toHaveLength(1);
    expect(Object.keys(reports[0] as object).sort()).toEqual([...ALLOWED_KEYS].sort());
  });

  it('only the allowlisted fields exist on a report', () => {
    const report = buildReport(new TypeError('secret text'), {
      route: '/booking/12345',
      requestId: 'abcd-1234-efgh',
      statusCode: 502,
    });
    expect(Object.keys(report).sort()).toEqual([...ALLOWED_KEYS].sort());
    expect(report.errorType).toBe('TypeError');
    expect(report.statusCode).toBe(502);
    expect(report.requestId).toBe('abcd-1234-efgh');
  });

  it('keeps stack frames (function, file, line, column) and drops the message line and URLs', () => {
    const frames = parseStackFrames(
      'Error: secret message\n' +
        '    at renderQueue (https://app.example/_next/static/page.js?token=abc:12:34)\n' +
        '    at https://app.example/_next/static/other.js:5:6',
    );
    expect(frames).toEqual([
      { fn: 'renderQueue', file: 'page.js', line: 12, col: 34 },
      { fn: '<anonymous>', file: 'other.js', line: 5, col: 6 },
    ]);
    expect(JSON.stringify(frames)).not.toMatch(/secret|token|https/);
  });

  it('route names never contain query strings, hashes or ids', () => {
    expect(routeName('/dispatch/3f2b8a3e-7c1d-4a8e-9f55-0f6c9f8d2b11?q=Asha#x')).toBe(
      '/dispatch/:id',
    );
    expect(routeName('https://web.example/bookings/12345?address=Park+Street')).toBe(
      '/bookings/:id',
    );
    expect(routeName('/api/v1/bookings/BN-7F3K9/cancel')).toBe('/api/v1/bookings/:id/cancel');
    expect(routeName('/')).toBe('/');
  });

  it('rejects a request id or error name that could carry free text', () => {
    const error = new Error('x');
    error.name = 'Booking BN-1 for Asha failed';
    const report = buildReport(error, { requestId: 'Asha at 14 Park Street' });
    expect(report.errorType).toBe('Error');
    expect(report.requestId).toBeUndefined();
  });

  it('a non-Error value (a rejected string) carries no text at all', () => {
    const report = buildReport('Asha at 14 Park Street');
    expect(JSON.stringify(report)).not.toContain('Asha');
    expect(report.errorType).toBe('NonError');
  });

  it('backend failures are reported by status, request id and route name only', () => {
    const { reports, restore } = recordReports();
    try {
      captureBackendFailure({
        statusCode: 503,
        requestId: 'corr-12345678',
        route: '/api/v1/dispatch/bookings/3f2b8a3e-7c1d-4a8e-9f55-0f6c9f8d2b11',
      });
    } finally {
      restore();
    }
    expect(reports[0]).toMatchObject({
      errorType: 'BackendError',
      statusCode: 503,
      requestId: 'corr-12345678',
      route: '/api/v1/dispatch/bookings/:id',
    });
  });

  it('the development stand-in keeps recent reports, logs them and says it sent nothing', () => {
    const log = vi.fn();
    const tracker = createDevErrorTracker(log);
    expect(tracker.isStandIn).toBe(true);
    tracker.capture(buildReport(new Error('x')));
    expect(tracker.recent).toHaveLength(1);
    expect(log.mock.calls[0]?.[0]).toMatch(/not sent anywhere/);
  });
});
