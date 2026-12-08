import type { ComponentType, ReactNode } from 'react';
import { Button } from './Button';
import { ThemeToggle } from './ThemeToggle';

export type ShellNavItem = { href: string; label: string; current?: boolean };

export type ShellLinkProps = {
  href: string;
  children: ReactNode;
  'aria-current'?: 'page';
};

function AnchorLink({ href, children, ...rest }: ShellLinkProps) {
  return (
    <a href={href} {...rest}>
      {children}
    </a>
  );
}

/**
 * The page frame for staff apps: skip link, navigation, top bar and the main landmark. It is purely
 * presentational: the app decides which navigation items exist and what signing out does.
 * Pass `linkComponent` (for example Next.js Link) for client-side navigation.
 */
export function AppShell({
  brand,
  title,
  navLabel = 'Main',
  nav,
  linkComponent: LinkComponent = AnchorLink,
  userLabel,
  onSignOut,
  banner,
  children,
}: {
  brand: string;
  title: string;
  navLabel?: string;
  nav: readonly ShellNavItem[];
  linkComponent?: ComponentType<ShellLinkProps>;
  userLabel: string;
  onSignOut: () => void;
  banner?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      {banner}
      <div className="shell">
        <nav className="shell-nav" aria-label={navLabel}>
          <div className="brand">{brand}</div>
          <ul>
            {nav.map((item) => (
              <li key={item.href}>
                <LinkComponent href={item.href} aria-current={item.current ? 'page' : undefined}>
                  {item.label}
                </LinkComponent>
              </li>
            ))}
          </ul>
        </nav>
        <header className="shell-top">
          <strong>{title}</strong>
          <div className="shell-user">
            <ThemeToggle />
            <span className="who">{userLabel}</span>
            <Button variant="secondary" onClick={onSignOut}>
              Sign out
            </Button>
          </div>
        </header>
        <main id="main" className="shell-main" tabIndex={-1}>
          {children}
        </main>
      </div>
    </>
  );
}
