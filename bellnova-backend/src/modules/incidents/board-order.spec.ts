import { compareBoardItems } from './incidents.service';

const item = (priority: number, since: string, unacknowledged?: boolean) => ({
  priority,
  since,
  unacknowledged,
});

describe('compareBoardItems', () => {
  it('puts the highest priority first', () => {
    expect(
      [item(50, '2026-12-01T10:00:00Z'), item(100, '2026-12-01T11:00:00Z')].sort(
        compareBoardItems,
      )[0].priority,
    ).toBe(100);
  });

  it('puts unacknowledged incidents before acknowledged ones of the same priority, even if newer', () => {
    const acknowledged = item(100, '2026-12-01T09:00:00Z', false);
    const unacknowledged = item(100, '2026-12-01T10:00:00Z', true);
    expect([acknowledged, unacknowledged].sort(compareBoardItems)[0]).toBe(unacknowledged);
  });

  it('orders equals by age, oldest first', () => {
    const older = item(40, '2026-12-01T09:00:00Z');
    const newer = item(40, '2026-12-01T10:00:00Z');
    expect([newer, older].sort(compareBoardItems)[0]).toBe(older);
  });

  it('never lets an acknowledged incident outrank a higher priority item', () => {
    expect(
      [item(100, '2026-12-01T09:00:00Z', true), item(75, '2026-12-01T08:00:00Z')].sort(
        compareBoardItems,
      )[0].priority,
    ).toBe(100);
  });
});
