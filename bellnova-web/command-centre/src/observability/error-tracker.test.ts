import { describe, expect, it, vi } from 'vitest';
import {
  buildReport,
  createDevErrorTracker,
  getErrorTracker,
  scrubContext,
  scrubText,
  setErrorTracker,
  captureException,
} from './error-tracker';

describe('error tracker adapter', () => {
  it('removes phone numbers and tokens from text', () => {
    expect(scrubText('call +91 98765 43210 now')).not.toMatch(/9876/);
    expect(scrubText('bearer eyJhbGciOi.eyJzdWIiOi.abc123def')).toContain('[token]');
  });

  it('drops sensitive context keys and scrubs the rest', () => {
    const clean = scrubContext({
      phone: '+919999900001',
      accessToken: 'x',
      otpCode: '1',
      userName: 'A. Kumar',
      route: '/dispatch',
      detail: 'failed for +919999900001',
      status: 500,
    });
    expect(clean).toEqual({ route: '/dispatch', detail: 'failed for [number]', status: 500 });
  });

  it('builds a report from an Error with a scrubbed message and stack', () => {
    const report = buildReport({ error: new Error('boom for +919999900001') });
    expect(report.kind).toBe('exception');
    expect(report.message).toBe('boom for [number]');
    expect(report.stack).not.toMatch(/9999900001/);
  });

  it('the development stand-in keeps recent reports, logs them and says it sent nothing', () => {
    const log = vi.fn();
    const tracker = createDevErrorTracker(log);
    expect(tracker.isStandIn).toBe(true);
    tracker.capture(buildReport({ message: 'hello' }));
    expect(tracker.recent).toHaveLength(1);
    expect(log.mock.calls[0]?.[0]).toMatch(/not sent anywhere/);
  });

  it('a real adapter can replace the stand-in and receives only scrubbed reports', () => {
    const received: string[] = [];
    const previous = getErrorTracker();
    setErrorTracker({
      name: 'fake-provider',
      isStandIn: false,
      capture: (report) => received.push(report.message),
    });
    captureException(new Error('failed for +919999900001'));
    setErrorTracker(previous);
    expect(received).toEqual(['failed for [number]']);
  });
});
