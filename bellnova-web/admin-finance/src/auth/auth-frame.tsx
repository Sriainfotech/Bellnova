import { AuthPage, Icon, ThemeToggle } from '@bellnova/ui';
import type { ReactNode } from 'react';
import { BrandMark } from '@/ui/shell';

/** A route drawn between a hospital, a vehicle and a destination: decoration only, hidden from assistive technology. */
function RouteArt() {
  return (
    <svg
      className="auth-art"
      viewBox="0 0 440 190"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path className="auth-art-route" d="M28 150C112 150 120 52 206 66S330 142 412 40" />
      <path
        className="auth-art-trail"
        pathLength="1"
        d="M28 150C112 150 120 52 206 66S330 142 412 40"
      />
      <circle className="auth-art-halo" cx="206" cy="66" r="22" />
      <circle className="auth-art-node" cx="28" cy="150" r="9" />
      <circle className="auth-art-node" cx="206" cy="66" r="9" />
      <circle className="auth-art-node auth-art-end" cx="412" cy="40" r="9" />
      <path className="auth-art-plus" d="M28 145v10M23 150h10" />
      <path className="auth-art-plus" d="M412 35v10M407 40h10" />
    </svg>
  );
}

/** The brand panel beside every sign-in screen. Words only state what the console actually does. */
function BrandPanel() {
  return (
    <>
      <div className="auth-panel-brand">
        <BrandMark />
        <span>
          BELNOVA
          <small>Operations console</small>
        </span>
      </div>
      <div className="auth-panel-hero">
        <RouteArt />
        <h2>
          Emergency transport, <em>coordinated</em> and accountable.
        </h2>
        <p>
          The operations console for compliance, finance and analytics across BELNOVA&apos;s partner
          fleets and hospitals.
        </p>
      </div>
      <ul className="auth-panel-points">
        <li>
          <span className="auth-point-icon">
            <Icon name="shield" size={18} />
          </span>
          <span>Only vehicles and crews that pass every compliance rule are offered trips.</span>
        </li>
        <li>
          <span className="auth-point-icon">
            <Icon name="clipboard" size={18} />
          </span>
          <span>Every privileged action is recorded with who did it and why.</span>
        </li>
        <li>
          <span className="auth-point-icon">
            <Icon name="scale" size={18} />
          </span>
          <span>
            Money moves in exact amounts, with a second person approving where it matters.
          </span>
        </li>
      </ul>
      <p className="auth-panel-foot">For BELNOVA staff. What you can open depends on your role.</p>
    </>
  );
}

/** Where the person is in signing in: number, then code, then (for some roles) the authenticator. */
export function SignInSteps({ current }: { current: 1 | 2 | 3 }) {
  const steps = ['Mobile number', 'One-time code', 'Two-step check'];
  return (
    <ol className="auth-steps" aria-label="Sign-in progress">
      {steps.map((label, i) => (
        <li
          key={label}
          aria-current={current === i + 1 ? 'step' : undefined}
          data-state={current === i + 1 ? 'current' : current > i + 1 ? 'done' : 'todo'}
        >
          <span className="auth-step-dot" aria-hidden="true">
            {current > i + 1 ? <Icon name="tick" size={12} /> : i + 1}
          </span>
          <span className="auth-step-label">{label}</span>
        </li>
      ))}
    </ol>
  );
}

/** AuthPage with the BELNOVA brand panel: used by every console sign-in screen. */
export function ConsoleAuthPage({ children }: { children: ReactNode }) {
  return (
    <AuthPage
      panel={<BrandPanel />}
      panelLabel="About the BELNOVA console"
      toolbar={<ThemeToggle />}
    >
      {children}
      <p className="auth-trust">
        <Icon name="lock" size={14} />
        <span>
          Every sign-in needs a one-time code. Roles that can change money or access add a second
          check.
        </span>
      </p>
    </AuthPage>
  );
}
