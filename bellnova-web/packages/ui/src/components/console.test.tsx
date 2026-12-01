import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Dialog, Notice, SchematicMap, TextArea, projectMarkers } from '../index';

// jsdom has no <dialog> behaviour: give it the minimum the browser provides.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

describe('dispatch console components', () => {
  it('Notice: success is announced politely, errors immediately', () => {
    render(
      <>
        <Notice kind="success">done</Notice>
        <Notice kind="error">bad</Notice>
      </>,
    );
    expect(screen.getByText('done')).toHaveAttribute('role', 'status');
    expect(screen.getByText('bad')).toHaveAttribute('role', 'alert');
  });

  it('TextArea connects its label, hint and error', () => {
    const { rerender } = render(<TextArea label="Reason" hint="Recorded in the audit log" />);
    expect(screen.getByLabelText('Reason')).toHaveAccessibleDescription(
      'Recorded in the audit log',
    );
    rerender(<TextArea label="Reason" error="A reason is required" />);
    expect(screen.getByLabelText('Reason')).toHaveAttribute('aria-invalid', 'true');
  });

  it('Dialog opens modally with a title and reports Escape-style cancellation', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Dialog open={false} title="Override" onClose={onClose}>
        <p>body</p>
      </Dialog>,
    );
    expect(screen.queryByText('body')).not.toBeInTheDocument(); // closed content is not even rendered
    rerender(
      <Dialog open title="Override" onClose={onClose}>
        <p>body</p>
      </Dialog>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Override' });
    expect(within(dialog).getByText('body')).toBeInTheDocument();
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalled();
  });

  it('SchematicMap labels itself as a stand-in and describes itself for screen readers', () => {
    render(
      <SchematicMap
        label="Pickup and ambulances"
        markers={[
          { id: 'p', label: 'Pickup', lat: 17.385, lng: 78.48, kind: 'pickup' },
          { id: 'a', label: 'TS09', lat: 17.39, lng: 78.49, kind: 'eligible', badge: '1' },
        ]}
      />,
    );
    expect(screen.getByText('Simulated map')).toBeInTheDocument();
    expect(screen.getByText(/without streets/i)).toBeInTheDocument();
    expect(screen.getByRole('img')).toHaveAccessibleName(
      /2 markers.*table lists the same information/i,
    );
  });

  it('SchematicMap places markers in proportion, north up, inside the drawing', () => {
    const markers = [
      { id: 'a', label: 'a', lat: 17.38, lng: 78.48, kind: 'excluded' as const },
      { id: 'b', label: 'b', lat: 17.4, lng: 78.5, kind: 'excluded' as const },
    ];
    const place = projectMarkers(markers);
    const a = place(markers[0] as (typeof markers)[number]);
    const b = place(markers[1] as (typeof markers)[number]);
    expect(b.y).toBeLessThan(a.y); // farther north is higher on the screen
    expect(b.x).toBeGreaterThan(a.x); // farther east is to the right
    for (const p of [a, b]) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeGreaterThanOrEqual(0);
    }
  });

  it('Dialog buttons inside can be used with the keyboard', async () => {
    const onClick = vi.fn();
    render(
      <Dialog open title="Confirm" onClose={() => undefined}>
        <button onClick={onClick}>Send offer</button>
      </Dialog>,
    );
    screen.getByRole('button', { name: 'Send offer' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalled();
  });
});
