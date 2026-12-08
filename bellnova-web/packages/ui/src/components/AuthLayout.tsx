import type { ReactNode } from 'react';

/**
 * Page for sign-in style screens. Provides the page's main landmark. With `panel`, the page is split: a brand
 * panel (a complementary landmark) beside the form; without it, the form is centred as before.
 */
export function AuthPage({
  children,
  panel,
  panelLabel = 'About this service',
  toolbar,
}: {
  children: ReactNode;
  panel?: ReactNode;
  panelLabel?: string;
  /** Small controls pinned to the corner of the form side, such as the colour theme switch. */
  toolbar?: ReactNode;
}) {
  if (!panel) {
    return (
      <main id="main" className="auth-page">
        {toolbar ? <div className="auth-toolbar">{toolbar}</div> : null}
        <div>{children}</div>
      </main>
    );
  }
  return (
    <div className="auth-page has-panel">
      <aside className="auth-panel" aria-label={panelLabel}>
        {panel}
      </aside>
      <main id="main" className="auth-main">
        {toolbar ? <div className="auth-toolbar">{toolbar}</div> : null}
        <div>{children}</div>
      </main>
    </div>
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
