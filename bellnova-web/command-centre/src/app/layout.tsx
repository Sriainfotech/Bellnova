import '@bellnova/ui/styles.css';
import { themeInitScript } from '@bellnova/ui/theme';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { SessionProvider } from '@/auth/session-provider';
import { ErrorReporting } from '@/observability/error-reporting';

export const metadata: Metadata = {
  title: 'Bellnova Command Centre',
  description: 'Dispatch and operations console for Bellnova supervisors and dispatchers.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <ErrorReporting />
        <SessionProvider>{children}</SessionProvider>
      </body>
    </html>
  );
}
