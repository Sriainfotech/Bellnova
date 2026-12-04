'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Loads data when the component mounts or `fetcher` changes (wrap it in useCallback), and again when
 * `reload()` is called after a change. Failures are kept so the screen can show them.
 */
export function useResource<T>(fetcher: () => Promise<T>): {
  data: T | null;
  error: unknown;
  reload: () => void;
} {
  const [result, setResult] = useState<{ data: T | null; error: unknown }>({
    data: null,
    error: null,
  });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetcher().then(
      (data) => {
        if (!cancelled) setResult({ data, error: null });
      },
      (error: unknown) => {
        if (!cancelled) setResult((r) => ({ ...r, error }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [fetcher, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data: result.data, error: result.error, reload };
}
