import type { ReactNode } from 'react';
import { Notice } from './Notice';

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

/** A group of key numbers. Use StatTile children. */
export function StatGrid({ children }: { children: ReactNode }) {
  return <dl className="stat-grid">{children}</dl>;
}

export function StatTile({
  label,
  value,
  hint,
  tone,
  icon,
  visual,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: 'warning' | 'danger' | 'success' | 'info';
  /** A small decorative icon shown before the label. */
  icon?: ReactNode;
  /** A small decorative graphic under the value, such as a sparkline. Hidden from assistive technology. */
  visual?: ReactNode;
}) {
  return (
    <div className="stat-tile" data-tone={tone}>
      <dt>
        {icon ? (
          <span className="stat-icon" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        {label}
      </dt>
      <dd>
        <strong className="stat-value">{value}</strong>
        {hint ? <span className="stat-hint">{hint}</span> : null}
        {visual ? (
          <span className="stat-visual" aria-hidden="true">
            {visual}
          </span>
        ) : null}
      </dd>
    </div>
  );
}

export type ChipOption = { value: string; label: string; count?: number };

/** A row of toggle buttons for filtering a list. Operable with Tab, Space and Enter. */
export function FilterChips({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly ChipOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="chip"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
          {option.count !== undefined ? <span className="chip-count">{option.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** A small label with colour AND text, so colour is never the only signal. */
export function StatusBadge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className="badge" data-tone={tone}>
      {children}
    </span>
  );
}

/** A table inside a keyboard-scrollable region. `stale` dims it and marks it as out of date. */
export function DataTable({
  caption,
  stale = false,
  children,
}: {
  caption: string;
  stale?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className="table-wrap"
      role="region"
      aria-label={caption}
      // A scrollable region must be reachable by keyboard (axe: scrollable-region-focusable).
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      data-stale={stale ? 'true' : undefined}
    >
      <table className="data-table">
        <caption className="visually-hidden">{caption}</caption>
        {children}
      </table>
    </div>
  );
}

/** A loading message with a spinner. Keeps the words (and role=status) so assistive technology hears them. */
export function LoadingState({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="loading-state">
      <span className="bn-spinner" aria-hidden="true" />
      {children}
    </p>
  );
}

export type LiveState = 'live' | 'polling' | 'stale' | 'connecting';

const LIVE_LABEL: Record<LiveState, string> = {
  live: 'Live',
  polling: 'Live updates paused',
  stale: 'Out of date',
  connecting: 'Connecting',
};

/**
 * Shows whether the data on screen is current. Rules (Milestone 7b): stale data is NEVER presented as
 * current. When the live connection drops, a warning says so and the screen refreshes by polling; when
 * even that fails, an alert says the data is out of date. `updatedText` stays outside the live region so
 * a ticking clock does not interrupt screen readers.
 */
export function LiveStatusBar({
  state,
  updatedText,
  pollSeconds,
}: {
  state: LiveState;
  updatedText: string;
  pollSeconds?: number;
}) {
  return (
    <div>
      <div className="live-bar">
        <span className="live-pill" data-state={state} role="status">
          <span aria-hidden="true">{state === 'live' ? '●' : state === 'stale' ? '✕' : '◐'}</span>
          {LIVE_LABEL[state]}
        </span>
        <span className="live-updated">{updatedText}</span>
      </div>
      {state === 'polling' ? (
        <Notice kind="warning" role="status">
          <strong>Live connection lost.</strong> Showing the latest data, refreshed every{' '}
          {pollSeconds ?? 5} seconds until the live connection returns.
        </Notice>
      ) : null}
      {state === 'stale' ? (
        <Notice kind="error" role="alert">
          <strong>This information is out of date.</strong> The latest update did not arrive, so the
          bookings below may no longer be correct. Do not rely on them until this message
          disappears.
        </Notice>
      ) : null}
    </div>
  );
}

export type TimelineItem = {
  id: string;
  title: ReactNode;
  time: string;
  /** Machine-readable time for the <time> element. */
  dateTime: string;
  detail?: ReactNode;
};

/** Oldest first. */
export function Timeline({ label, items }: { label: string; items: readonly TimelineItem[] }) {
  return (
    <ol className="timeline" aria-label={label}>
      {items.map((item) => (
        <li key={item.id}>
          <div>{item.title}</div>
          <div className="timeline-meta">
            <time dateTime={item.dateTime}>{item.time}</time>
          </div>
          {item.detail ? <div className="timeline-meta">{item.detail}</div> : null}
        </li>
      ))}
    </ol>
  );
}

export function DescriptionList({
  items,
}: {
  items: readonly { term: string; description: ReactNode }[];
}) {
  return (
    <dl className="desc-list">
      {items.map((item) => (
        <div key={item.term} style={{ display: 'contents' }}>
          <dt>{item.term}</dt>
          <dd>{item.description}</dd>
        </div>
      ))}
    </dl>
  );
}
