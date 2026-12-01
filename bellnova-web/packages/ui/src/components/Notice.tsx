import type { ReactNode } from 'react';

export type NoticeKind = 'info' | 'success' | 'warning' | 'error';

/**
 * A message box. Errors and warnings are announced immediately; information and success politely.
 */
export function Notice({
  kind = 'info',
  role,
  children,
}: {
  kind?: NoticeKind;
  role?: 'alert' | 'status';
  children: ReactNode;
}) {
  const defaultRole = kind === 'error' || kind === 'warning' ? 'alert' : 'status';
  return (
    <div className={`notice notice-${kind}`} role={role ?? defaultRole}>
      {children}
    </div>
  );
}
