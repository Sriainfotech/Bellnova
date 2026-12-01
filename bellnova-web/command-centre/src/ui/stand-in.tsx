import { StandInBanner } from '@bellnova/ui';

/**
 * Anything that is a development stand-in (not a real provider) must say so on screen. Real SMS,
 * map, payment and error-tracking providers are undecided (OQ-004, OQ-015, OQ-023); until they are
 * chosen the stand-ins stay clearly labelled.
 */
export const DEV_STANDINS_ENABLED = process.env.NEXT_PUBLIC_DEV_STANDINS === 'true';

export function EnvironmentBanner() {
  return (
    <StandInBanner enabled={DEV_STANDINS_ENABLED}>
      This environment uses stand-ins for SMS sign-in codes, the map and error reporting. They do
      not reach real people or real services.
    </StandInBanner>
  );
}
