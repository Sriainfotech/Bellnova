import type { ReactNode } from 'react';

/**
 * Anything that is a development stand-in (not a real provider) must say so on screen, so nobody
 * mistakes it for production behaviour.
 */
export function StandInBadge({ children = 'Development stand-in' }: { children?: string }) {
  return <span className="badge-standin">{children}</span>;
}

/** A full-width notice listing which parts of this environment are stand-ins. */
export function StandInBanner({
  enabled = true,
  children,
}: {
  enabled?: boolean;
  children: ReactNode;
}) {
  if (!enabled) return null;
  return (
    <div className="standin-banner" role="region" aria-label="Environment notice">
      <StandInBadge /> {children}
    </div>
  );
}
