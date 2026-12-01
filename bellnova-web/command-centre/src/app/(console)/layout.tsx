import type { ReactNode } from 'react';
import { ConsoleGuard } from '@/auth/guards';
import { LiveProvider } from '@/live/live-provider';
import { Shell } from '@/ui/shell';

export default function ConsoleLayout({ children }: { children: ReactNode }) {
  return (
    <ConsoleGuard>
      {/* One real-time connection for the whole console, opened only for signed-in staff. */}
      <LiveProvider>
        <Shell>{children}</Shell>
      </LiveProvider>
    </ConsoleGuard>
  );
}
