import type { ReactNode } from 'react';
import { ConsoleGuard } from '@/auth/guards';
import { Shell } from '@/ui/shell';

export default function ConsoleLayout({ children }: { children: ReactNode }) {
  return (
    <ConsoleGuard>
      <Shell>{children}</Shell>
    </ConsoleGuard>
  );
}
