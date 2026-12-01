import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { SessionProvider } from '@/auth/session-provider';
import './globals.css';

export const metadata: Metadata = {
  title: 'Bellnova Command Centre',
  description: 'Dispatch and operations console for Bellnova supervisors and dispatchers.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <SessionProvider>{children}</SessionProvider>
      </body>
    </html>
  );
}
