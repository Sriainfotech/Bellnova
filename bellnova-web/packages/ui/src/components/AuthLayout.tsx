import type { ReactNode } from 'react';

/** Centered page for sign-in style screens. Provides the page's main landmark. */
export function AuthPage({ children }: { children: ReactNode }) {
  return (
    <main id="main" className="auth-page">
      <div>{children}</div>
    </main>
  );
}

export function AuthCard({
  brand,
  title,
  children,
}: {
  brand: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="auth-card">
      <div className="brand">{brand}</div>
      <h1>{title}</h1>
      {children}
    </div>
  );
}
