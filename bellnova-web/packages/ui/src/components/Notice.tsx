import type { ReactNode } from 'react';

export type NoticeKind = 'info' | 'warning' | 'error';

/** A message box. Errors and warnings are announced immediately, information politely. */
export function Notice({
  kind = 'info',
  role,
  children,
}: {
  kind?: NoticeKind;
  role?: 'alert' | 'status';
  children: ReactNode;
}) {
  return (
    <div className={`notice notice-${kind}`} role={role ?? (kind === 'info' ? 'status' : 'alert')}>
      {children}
    </div>
  );
}
