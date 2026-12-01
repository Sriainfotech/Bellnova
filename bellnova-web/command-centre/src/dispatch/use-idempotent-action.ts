'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isApiError } from '@/api/errors';

export type ActionState =
  | { phase: 'idle' }
  | { phase: 'sending' }
  /** No answer arrived (network loss, timeout): the action may or may not have been applied. */
  | { phase: 'unconfirmed' }
  /** The server said the booking changed (409), for example because another dispatcher acted first. */
  | { phase: 'conflict'; message: string }
  | { phase: 'failed'; error: unknown }
  | { phase: 'done' };

/**
 * Runs ONE state change safely.
 *
 *  - Every intention gets its own Idempotency-Key, created when the action is first sent.
 *  - If the answer is lost (the request throws instead of the server replying), the action is NOT
 *    repeated on its own and the key and the exact request are kept. `retry()` sends the SAME request
 *    with the SAME key, so the backend returns the first result instead of acting twice.
 *  - A definite answer (success, 400, 403, 409...) ends the attempt and discards the key. A "still being
 *    processed" 409 is not definite: the key is kept and the person may retry.
 *  - A 409 conflict calls `onConflict` so the screen can refresh and show what the other person did.
 */
export function useIdempotentAction<Payload, Result>(options: {
  send: (payload: Payload, idempotencyKey: string) => Promise<Result>;
  onDone: (result: Result) => void;
  onConflict: () => void;
}) {
  const [state, setState] = useState<ActionState>({ phase: 'idle' });
  const pending = useRef<{ payload: Payload; key: string } | null>(null);
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  const attempt = useCallback(async (payload: Payload, key: string) => {
    setState({ phase: 'sending' });
    try {
      const result = await optionsRef.current.send(payload, key);
      pending.current = null;
      setState({ phase: 'done' });
      optionsRef.current.onDone(result);
    } catch (error) {
      if (!isApiError(error)) {
        pending.current = { payload, key }; // keep: a retry must repeat exactly this request
        setState({ phase: 'unconfirmed' });
        return;
      }
      if (error.status === 409 && /still being processed/i.test(error.message)) {
        pending.current = { payload, key };
        setState({ phase: 'unconfirmed' });
        return;
      }
      pending.current = null;
      if (error.status === 409) {
        setState({ phase: 'conflict', message: error.message });
        optionsRef.current.onConflict();
      } else {
        setState({ phase: 'failed', error });
      }
    }
  }, []);

  const run = useCallback(
    (payload: Payload) => {
      if (pending.current) return; // an unconfirmed action must be retried, not replaced
      void attempt(payload, crypto.randomUUID());
    },
    [attempt],
  );

  const retry = useCallback(() => {
    if (pending.current) void attempt(pending.current.payload, pending.current.key);
  }, [attempt]);

  const reset = useCallback(() => {
    pending.current = null;
    setState({ phase: 'idle' });
  }, []);

  return { state, run, retry, reset, hasUnconfirmed: state.phase === 'unconfirmed' };
}
