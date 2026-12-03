import { describe, expect, it, vi } from 'vitest';
import { createSingleFlight } from './single-flight';

describe('single flight', () => {
  it('shares one run between concurrent callers with the same key', async () => {
    const flight = createSingleFlight<number>();
    let release!: (n: number) => void;
    const run = vi.fn(() => new Promise<number>((resolve) => (release = resolve)));
    const a = flight('k', run);
    const b = flight('k', run);
    release(7);
    expect(await Promise.all([a, b])).toEqual([7, 7]);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs again once the first run has finished, and keeps different keys apart', async () => {
    const flight = createSingleFlight<string>();
    const run = vi.fn().mockResolvedValue('x');
    await flight('a', run);
    await flight('a', run);
    await Promise.all([flight('a', run), flight('b', run)]);
    expect(run).toHaveBeenCalledTimes(4);
  });
});
