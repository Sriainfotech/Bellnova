'use client';

import { Button, Dialog, TextArea } from '@bellnova/ui';
import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ErrorNotice } from './error-notice';

/**
 * A confirmation that needs a reason (the prototype asks for one on every privileged action, and the
 * API refuses the call without it). `onConfirm` receives the trimmed reason and may throw: the error is
 * shown in the dialog and the dialog stays open.
 */
export function ReasonDialog({
  open,
  title,
  confirmLabel,
  danger = false,
  onClose,
  onConfirm,
  children,
}: {
  open: boolean;
  title: string;
  confirmLabel: string;
  danger?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
  children?: ReactNode;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function close() {
    setReason('');
    setError(null);
    onClose();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      setReason('');
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} title={title} onClose={close}>
      <form onSubmit={submit} noValidate>
        {children}
        <ErrorNotice error={error} />
        <TextArea
          label="Reason"
          hint="Saved in the audit log with your name."
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
        />
        <div className="dialog-actions">
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button
            type="submit"
            className={danger ? 'btn-danger' : undefined}
            disabled={busy || reason.trim().length < 3}
          >
            {busy ? 'Saving…' : confirmLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
