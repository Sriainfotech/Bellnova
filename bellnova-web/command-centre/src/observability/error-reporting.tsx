'use client';

import { useEffect } from 'react';
import { DEV_STANDINS_ENABLED } from '@/ui/stand-in';
import {
  captureException,
  createDevErrorTracker,
  getErrorTracker,
  setErrorTracker,
} from './error-tracker';

declare global {
  interface Window {
    /** Development stand-in only: the reports the stand-in tracker has received (used by browser tests). */
    __bellnovaDevErrors?: readonly unknown[];
  }
}

/** Installs the tracker and reports errors nobody caught. Renders nothing. */
export function ErrorReporting() {
  useEffect(() => {
    if (getErrorTracker().isStandIn && DEV_STANDINS_ENABLED) {
      const tracker = createDevErrorTracker();
      setErrorTracker(tracker);
      window.__bellnovaDevErrors = tracker.recent;
    }
    const onError = (event: ErrorEvent) =>
      captureException(event.error ?? event.message, { source: 'window.onerror' });
    const onRejection = (event: PromiseRejectionEvent) =>
      captureException(event.reason, { source: 'unhandledrejection' });
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);
  return null;
}
