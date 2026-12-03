'use client';

import { screenById } from '@/screens/registry';
import { AccessDenied } from '@/ui/screen-frame';

/** Direct link to AU-12 (the shell also shows it in place when a screen is not permitted). */
export default function ForbiddenPage() {
  return <AccessDenied screen={screenById('A-08')} />;
}
