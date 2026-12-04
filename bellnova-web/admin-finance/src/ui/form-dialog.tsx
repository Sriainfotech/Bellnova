'use client';

import { Button, Dialog } from '@bellnova/ui';
import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ErrorNotice } from './error-notice';

/**
 * A small form in a dialog, for actions that need typed input but no reason (adding a department, say).
 * `onSubmit` may throw: the error is shown in the dialog and the dialog stays open. Actions that change
 * who can do what, or that go live, use ReasonDialog instead.
 */
export function FormDialog({
  open,
  title,
  submitLabel,
  canSubmit = true,
  onClose,
  onSubmit,
  children,
}: {
  open: boolean;
  title: string;
  submitLabel: string;
  canSubmit?: boolean;
  onClose: () => void;
  onSubmit: () => Promise<void>;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function close() {
    setError(null);
    onClose();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit();
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} title={title} onClose={close}>
      <form onSubmit={(e) => void submit(e)} noValidate>
        {children}
        <ErrorNotice error={error} />
        <div className="dialog-actions">
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !canSubmit}>
            {busy ? 'Saving…' : submitLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
