'use client';

import { useEffect, useRef } from 'react';

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;

/**
 * Calls `onIdle` after `minutes` without activity (AU-11). The value comes from the backend
 * (ADMIN_IDLE_TIMEOUT_MINUTES, a placeholder until OQ-023 #2 is answered). The token lifetimes still
 * bound the session on the server; this only closes an unattended screen sooner.
 */
export function useIdleSignout(minutes: number | null, onIdle: () => void): void {
  const last = useRef(0);
  const callback = useRef(onIdle);
  useEffect(() => {
    callback.current = onIdle;
  }, [onIdle]);

  useEffect(() => {
    if (!minutes) return;
    last.current = Date.now();
    const mark = () => {
      last.current = Date.now();
    };
    ACTIVITY_EVENTS.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    const limit = minutes * 60_000;
    const timer = setInterval(() => {
      if (Date.now() - last.current >= limit) {
        clearInterval(timer);
        callback.current();
      }
    }, 1000);
    return () => {
      ACTIVITY_EVENTS.forEach((e) => window.removeEventListener(e, mark));
      clearInterval(timer);
    };
  }, [minutes]);
}
