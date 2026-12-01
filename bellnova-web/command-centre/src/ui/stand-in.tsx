/**
 * Anything that is a development stand-in (not a real provider) must say so on screen, so nobody
 * mistakes it for production behaviour. Real SMS, map and payment providers are undecided (OQ-004,
 * OQ-015); until they are chosen the stand-ins stay clearly labelled.
 */
export const DEV_STANDINS_ENABLED = process.env.NEXT_PUBLIC_DEV_STANDINS === 'true';

export function StandInBadge({ children = 'Development stand-in' }: { children?: string }) {
  return <span className="badge-standin">{children}</span>;
}

export function StandInBanner() {
  if (!DEV_STANDINS_ENABLED) return null;
  return (
    <div className="standin-banner" role="note">
      <StandInBadge /> This environment uses stand-ins for SMS sign-in codes and the map. They do
      not reach real people or real services.
    </div>
  );
}
