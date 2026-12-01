import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  DataTable,
  FilterChips,
  LiveStatusBar,
  StatGrid,
  StatTile,
  StatusBadge,
  Timeline,
} from './operations';

describe('operations components', () => {
  it('StatTile exposes label and value as a term and its description', () => {
    render(
      <StatGrid>
        <StatTile label="Active bookings" value={12} hint="now" />
      </StatGrid>,
    );
    expect(screen.getByText('Active bookings').tagName).toBe('DT');
    expect(screen.getByText('12').closest('dd')).toBeInTheDocument();
  });

  it('FilterChips are toggle buttons with pressed state, operable by keyboard', async () => {
    const onChange = vi.fn();
    render(
      <FilterChips
        label="Queue segment"
        value="all"
        onChange={onChange}
        options={[
          { value: 'all', label: 'All', count: 3 },
          { value: 'hospital', label: 'Hospital', count: 1 },
        ]}
      />,
    );
    const group = screen.getByRole('group', { name: 'Queue segment' });
    expect(within(group).getByRole('button', { name: /All/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const hospital = within(group).getByRole('button', { name: /Hospital/ });
    hospital.focus();
    await userEvent.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith('hospital');
  });

  it('StatusBadge carries its meaning in text, not only colour', () => {
    render(<StatusBadge tone="danger">Not fulfilled</StatusBadge>);
    expect(screen.getByText('Not fulfilled')).toHaveAttribute('data-tone', 'danger');
  });

  it('DataTable is a labelled, keyboard-focusable region and can be marked stale', () => {
    const { rerender } = render(
      <DataTable caption="Booking queue">
        <tbody>
          <tr>
            <td>x</td>
          </tr>
        </tbody>
      </DataTable>,
    );
    const region = screen.getByRole('region', { name: 'Booking queue' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region).not.toHaveAttribute('data-stale');
    rerender(
      <DataTable caption="Booking queue" stale>
        <tbody>
          <tr>
            <td>x</td>
          </tr>
        </tbody>
      </DataTable>,
    );
    expect(screen.getByRole('region', { name: 'Booking queue' })).toHaveAttribute(
      'data-stale',
      'true',
    );
  });

  it('LiveStatusBar: live shows no warning; polling warns; stale raises an alert', () => {
    const { rerender } = render(<LiveStatusBar state="live" updatedText="Updated just now" />);
    expect(screen.getByRole('status')).toHaveTextContent('Live');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    rerender(<LiveStatusBar state="polling" updatedText="Updated 3 s ago" pollSeconds={5} />);
    expect(
      screen
        .getAllByRole('status')
        .map((e) => e.textContent)
        .join(' '),
    ).toMatch(/Live connection lost.*every 5 seconds/);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    rerender(<LiveStatusBar state="stale" updatedText="Last updated 2 min ago" />);
    expect(screen.getByRole('alert')).toHaveTextContent('out of date');
    expect(screen.getByRole('status')).toHaveTextContent('Out of date');
  });

  it('Timeline is an ordered list with machine-readable times', () => {
    render(
      <Timeline
        label="Booking timeline"
        items={[
          { id: '1', title: 'Created', time: '10:00', dateTime: '2026-12-01T10:00:00Z' },
          { id: '2', title: 'Searching', time: '10:01', dateTime: '2026-12-01T10:01:00Z' },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: 'Booking timeline' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(list.querySelector('time')).toHaveAttribute('datetime', '2026-12-01T10:00:00Z');
  });
});
