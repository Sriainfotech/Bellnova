import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AppShell, Button, Notice, StandInBanner, TextField } from '../index';

describe('@bellnova/ui', () => {
  it('Button is a real button and defaults to type="button"', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveAttribute('type', 'button');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalled();
  });

  it('TextField connects label, hint and error for screen readers', () => {
    const { rerender } = render(<TextField label="Phone" hint="Include the country code" />);
    const input = screen.getByLabelText('Phone');
    expect(input).toHaveAccessibleDescription('Include the country code');
    expect(input).not.toHaveAttribute('aria-invalid');
    rerender(<TextField label="Phone" hint="hint" error="Too short" />);
    expect(screen.getByLabelText('Phone')).toHaveAccessibleDescription('Too short');
    expect(screen.getByLabelText('Phone')).toHaveAttribute('aria-invalid', 'true');
  });

  it('Notice announces errors immediately and information politely', () => {
    render(
      <>
        <Notice kind="error">bad</Notice>
        <Notice kind="info">fyi</Notice>
      </>,
    );
    expect(screen.getByText('bad')).toHaveAttribute('role', 'alert');
    expect(screen.getByText('fyi')).toHaveAttribute('role', 'status');
  });

  it('StandInBanner renders nothing when disabled and labels itself when enabled', () => {
    const { rerender } = render(<StandInBanner enabled={false}>x</StandInBanner>);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    rerender(<StandInBanner>uses stand-ins</StandInBanner>);
    expect(screen.getByRole('region', { name: 'Environment notice' })).toHaveTextContent(
      'Development stand-in',
    );
  });

  it('AppShell has a skip link, labelled navigation, current page and one main landmark', async () => {
    const onSignOut = vi.fn();
    render(
      <AppShell
        brand="B"
        title="Console"
        nav={[
          { href: '/a', label: 'Alpha', current: true },
          { href: '/b', label: 'Beta' },
        ]}
        userLabel="Demo"
        onSignOut={onSignOut}
      >
        <p>content</p>
      </AppShell>,
    );
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute(
      'href',
      '#main',
    );
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Alpha' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Beta' })).not.toHaveAttribute('aria-current');
    expect(screen.getAllByRole('main')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(onSignOut).toHaveBeenCalled();
  });
});
