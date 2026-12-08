'use client';

import { useId, useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';
import { NO_DATA, shortDay } from './labels';

/**
 * Charts drawn as inline SVG (no chart library: ADR rule 8). Every figure arrives finished from the API and is only
 * drawn here: a chart never calculates a business number, it only turns values into positions and lengths.
 *
 * Accessibility: each chart has a text summary for screen readers and a "table" view of the same figures. Hovering
 * (or touching) the plot shows a crosshair and a tooltip. Colour never carries meaning alone: more than one series
 * always has a legend, and shares always list their labels and values.
 */
export type Point = { day: string; value: number | null; note?: string };
export type Series = { key: string; label: string; points: readonly Point[] };

const WIDTH = 760;
const HEIGHT = 250;
const LEFT = 92;
const RIGHT = 12;
const TOP = 14;
const BOTTOM = 28;

/** The next "round" number at or above `max`, so the top gridline reads cleanly. */
export function niceMax(max: number): number {
  if (max <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (max <= step * power) return step * power;
  }
  return 10 * power;
}

function summary(title: string, series: readonly Series[], format: (v: number) => string): string {
  const first = series[0];
  if (!first) return `${title}: no data in this range.`;
  const days = first.points;
  const range = `${shortDay(days[0]?.day ?? '')} to ${shortDay(days[days.length - 1]?.day ?? '')}`;
  const parts = series.map((s) => {
    const values = s.points.filter((p): p is Point & { value: number } => p.value !== null);
    if (values.length === 0) return `${s.label}: no data.`;
    const low = values.reduce((a, b) => (b.value < a.value ? b : a));
    const high = values.reduce((a, b) => (b.value > a.value ? b : a));
    const last = values[values.length - 1] as Point & { value: number };
    const prefix = series.length > 1 ? `${s.label}: ` : '';
    return `${prefix}${series.length > 1 ? 'highest' : 'Highest'} ${format(high.value)} on ${shortDay(high.day)}, lowest ${format(low.value)} on ${shortDay(low.day)}, latest ${format(last.value)} on ${shortDay(last.day)}.`;
  });
  if (series.every((s) => s.points.every((p) => p.value === null))) {
    return `${title}: no data in this range.`;
  }
  return `${title}, ${range}. ${parts.join(' ')}`;
}

/** Shared engine for one or more daily series, drawn as bars or as lines. */
function SeriesChart({
  title,
  series,
  format,
  kind,
  valueHeading,
  noteHeading,
}: {
  title: string;
  series: readonly Series[];
  format: (value: number) => string;
  kind: 'line' | 'bars';
  valueHeading: string;
  noteHeading?: string;
}) {
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  const days = series[0]?.points ?? [];
  const n = days.length;
  const hasData = series.some((s) => s.points.some((p) => p.value !== null));
  const plotW = WIDTH - LEFT - RIGHT;
  const plotH = HEIGHT - TOP - BOTTOM;
  const top = niceMax(Math.max(0, ...series.flatMap((s) => s.points.map((p) => p.value ?? 0))));
  const slot = n > 0 ? plotW / n : plotW;
  const x = (i: number) => LEFT + slot * i + slot / 2;
  const y = (v: number) => TOP + plotH - (v / top) * plotH;
  const base = TOP + plotH;
  const ticks = [0, top / 2, top];
  const labelAt = new Set([0, Math.floor((n - 1) / 2), n - 1]);
  const multi = series.length > 1;

  function onMove(e: PointerEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const px = ((e.clientX - box.left) / box.width) * WIDTH;
    if (px < LEFT || px > WIDTH - RIGHT) {
      setActive(null);
      return;
    }
    setActive(Math.min(n - 1, Math.max(0, Math.floor((px - LEFT) / slot))));
  }

  // A line breaks where a day has no value, instead of dropping to zero.
  function pathsOf(s: Series): { line: string[]; area: string[] } {
    const line: string[] = [];
    const area: string[] = [];
    let cur: { i: number; v: number }[] = [];
    const flush = () => {
      if (cur.length) {
        line.push(
          cur.map((c, k) => `${k ? 'L' : 'M'}${x(c.i).toFixed(1)} ${y(c.v).toFixed(1)}`).join(' '),
        );
        const first = cur[0]!;
        const last = cur[cur.length - 1]!;
        area.push(
          `${cur.map((c, k) => `${k ? 'L' : 'M'}${x(c.i).toFixed(1)} ${y(c.v).toFixed(1)}`).join(' ')} L${x(last.i).toFixed(1)} ${base} L${x(first.i).toFixed(1)} ${base} Z`,
        );
      }
      cur = [];
    };
    s.points.forEach((p, i) => {
      if (p.value === null) flush();
      else cur.push({ i, v: p.value });
    });
    flush();
    return { line, area };
  }

  const activePoints = active === null ? [] : series.map((s) => ({ s, p: s.points[active] }));
  const tipLeft = active === null ? 0 : (x(active) / WIDTH) * 100;
  const tipRight = tipLeft > 58;

  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      {multi ? (
        <ul className="chart-legend" aria-label={`Series in “${title}”`}>
          {series.map((s, i) => (
            <li key={s.key}>
              <span className={`chart-swatch s${i + 1}`} aria-hidden="true" />
              {s.label}
            </li>
          ))}
        </ul>
      ) : null}
      {hasData ? (
        <div className="chart-scroll">
          <div className="chart-plot">
            <svg
              viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
              role="img"
              aria-labelledby={`${id}-t`}
              className="chart-svg"
              onPointerMove={onMove}
              onPointerLeave={() => setActive(null)}
            >
              <title id={`${id}-t`}>{summary(title, series, format)}</title>
              <defs>
                {series.map((s, i) => (
                  <linearGradient key={s.key} id={`${id}-g${i}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" className={`chart-stop s${i + 1}`} stopOpacity="0.28" />
                    <stop offset="100%" className={`chart-stop s${i + 1}`} stopOpacity="0" />
                  </linearGradient>
                ))}
              </defs>
              {ticks.map((t) => (
                <g key={t}>
                  <line className="chart-grid" x1={LEFT} x2={WIDTH - RIGHT} y1={y(t)} y2={y(t)} />
                  <text className="chart-tick" x={LEFT - 8} y={y(t) + 4} textAnchor="end">
                    {format(t)}
                  </text>
                </g>
              ))}
              {days.map((p, i) =>
                labelAt.has(i) ? (
                  <text
                    key={p.day}
                    className="chart-tick"
                    x={x(i)}
                    y={HEIGHT - 8}
                    textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}
                  >
                    {shortDay(p.day)}
                  </text>
                ) : null,
              )}
              {active !== null ? (
                <rect
                  className="chart-band"
                  x={LEFT + slot * active}
                  y={TOP}
                  width={slot}
                  height={plotH}
                />
              ) : null}
              {kind === 'bars'
                ? series.map((s, si) =>
                    s.points.map((p, i) => {
                      if (p.value === null || p.value <= 0) return null;
                      const group = Math.max(2, slot - 3);
                      const w = Math.max(2, group / series.length - (multi ? 2 : 0));
                      const left =
                        x(i) - group / 2 + si * (group / series.length) + (multi ? 1 : 0);
                      const h = Math.max(1, (p.value / top) * plotH);
                      const r = Math.min(4, w / 2, h);
                      return (
                        <path
                          key={`${s.key}-${p.day}`}
                          className={`chart-mark s${si + 1}`}
                          d={`M${left} ${base} V${base - h + r} Q${left} ${base - h} ${left + r} ${base - h} H${left + w - r} Q${left + w} ${base - h} ${left + w} ${base - h + r} V${base} Z`}
                        />
                      );
                    }),
                  )
                : series.map((s, si) => {
                    const { line, area } = pathsOf(s);
                    return (
                      <g key={s.key}>
                        {!multi
                          ? area.map((d) => (
                              <path
                                key={d}
                                className="chart-area"
                                d={d}
                                fill={`url(#${id}-g${si})`}
                              />
                            ))
                          : null}
                        {line.map((d) => (
                          <path key={d} className={`chart-line s${si + 1}`} d={d} />
                        ))}
                        {s.points.map((p, i) =>
                          p.value !== null && (i === active || (n <= 14 && active === null)) ? (
                            <circle
                              key={p.day}
                              className={`chart-dot s${si + 1}${i === active ? ' is-active' : ''}`}
                              cx={x(i)}
                              cy={y(p.value)}
                              r={i === active ? 5 : 3}
                            />
                          ) : null,
                        )}
                      </g>
                    );
                  })}
            </svg>
            {active !== null ? (
              <div
                className={tipRight ? 'chart-tip is-right' : 'chart-tip'}
                style={{ left: `${tipLeft}%` }}
                aria-hidden="true"
              >
                <strong>{shortDay(days[active]?.day ?? '')}</strong>
                {activePoints.map(({ s, p }, i) => (
                  <span key={s.key}>
                    <span className={`chart-swatch s${i + 1}`} />
                    {multi ? `${s.label}: ` : ''}
                    {p && p.value !== null ? format(p.value) : NO_DATA}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="chart-empty">{NO_DATA} in this range.</p>
      )}
      <details className="chart-table">
        <summary>Show “{title}” as a table</summary>
        <table>
          <caption className="visually-hidden">{`${title}, table of figures`}</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              {series.map((s) => (
                <th key={s.key} scope="col">
                  {multi ? s.label : valueHeading}
                </th>
              ))}
              {noteHeading ? <th scope="col">{noteHeading}</th> : null}
            </tr>
          </thead>
          <tbody>
            {days.map((p, i) => (
              <tr key={p.day}>
                <th scope="row">{shortDay(p.day)}</th>
                {series.map((s) => {
                  const v = s.points[i]?.value ?? null;
                  return <td key={s.key}>{v === null ? NO_DATA : format(v)}</td>;
                })}
                {noteHeading ? <td>{p.note ?? '—'}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/** One daily series, as an area line or as bars. */
export function TrendChart({
  title,
  points,
  format,
  kind = 'line',
  valueHeading = 'Value',
  noteHeading,
}: {
  title: string;
  points: readonly Point[];
  format: (value: number) => string;
  kind?: 'line' | 'bars';
  valueHeading?: string;
  noteHeading?: string;
}) {
  return (
    <SeriesChart
      title={title}
      series={[{ key: 'value', label: valueHeading, points }]}
      format={format}
      kind={kind}
      valueHeading={valueHeading}
      noteHeading={noteHeading}
    />
  );
}

/** Two to four daily series that share one scale and one unit (for example bookings and completed trips). */
export function MultiTrendChart({
  title,
  series,
  format,
  kind = 'bars',
}: {
  title: string;
  series: readonly Series[];
  format: (value: number) => string;
  kind?: 'line' | 'bars';
}) {
  return (
    <SeriesChart
      title={title}
      series={series.slice(0, 4)}
      format={format}
      kind={kind}
      valueHeading="Value"
    />
  );
}

/** A tiny trend line for a headline figure. Decorative: the figure beside it and the charts below carry the data. */
export function Sparkline({ points }: { points: readonly (number | null)[] }) {
  const values = points.filter((v): v is number => v !== null);
  if (values.length < 2) return null;
  const w = 120;
  const h = 34;
  const pad = 3;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const x = (i: number) => pad + ((w - pad * 2) * i) / Math.max(1, points.length - 1);
  const y = (v: number) => h - pad - ((h - pad * 2) * (v - lo)) / span;
  const segs: { i: number; v: number }[][] = [];
  let cur: { i: number; v: number }[] = [];
  points.forEach((v, i) => {
    if (v === null) {
      if (cur.length) segs.push(cur);
      cur = [];
    } else cur.push({ i, v });
  });
  if (cur.length) segs.push(cur);
  const lastIdx = points.length - 1 - [...points].reverse().findIndex((v) => v !== null);
  const lastVal = points[lastIdx] as number;
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" focusable="false">
      {segs.map((seg) => (
        <path
          key={seg[0]!.i}
          className="spark-line"
          d={seg
            .map((c, k) => `${k ? 'L' : 'M'}${x(c.i).toFixed(1)} ${y(c.v).toFixed(1)}`)
            .join(' ')}
        />
      ))}
      <circle className="spark-dot" cx={x(lastIdx)} cy={y(lastVal)} r="2.6" />
    </svg>
  );
}

export type Bar = { key: string; label: string; value: number; display?: string };

/** A ranked list with a bar behind each row. The number is always written, so the bar is only a help. */
export function BreakdownBars({
  title,
  rows,
  format,
}: {
  title: string;
  rows: readonly Bar[];
  format: (value: number) => string;
}) {
  const top = Math.max(0, ...rows.map((r) => r.value));
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      {rows.length === 0 || top === 0 ? (
        <p className="chart-empty">{NO_DATA} in this range.</p>
      ) : (
        <ul className="bars">
          {rows.map((r, i) => (
            <li key={r.key}>
              <span className="bars-label">{r.label}</span>
              <span className="bars-track" aria-hidden="true">
                <span
                  className={`bars-fill s${(i % 4) + 1}`}
                  style={{ width: `${(r.value / top) * 100}%` }}
                />
              </span>
              <span className="bars-value">{r.display ?? format(r.value)}</span>
            </li>
          ))}
        </ul>
      )}
    </figure>
  );
}

export type ShareRow = { key: string; label: string; value: number; display?: string };

/**
 * The parts of a whole, as a ring with a legend that lists every label and value (colour is never the only cue).
 * Up to four parts get their own colour; any more are folded into "Other". Lengths come from the values given;
 * a percentage is written only when the API supplied one in `display`.
 */
export function ShareDonut({
  title,
  rows,
  format,
}: {
  title: string;
  rows: readonly ShareRow[];
  format: (value: number) => string;
}) {
  const positive = rows.filter((r) => r.value > 0);
  const head = positive.slice(0, 4);
  const rest = positive.slice(4);
  const parts: (ShareRow & { other?: boolean })[] = rest.length
    ? [
        ...head.slice(0, 3),
        {
          key: 'other',
          label: 'Other',
          value: [...head.slice(3), ...rest].reduce((a, r) => a + r.value, 0),
          other: true,
        },
      ]
    : head;
  const total = parts.reduce((a, r) => a + r.value, 0);
  const R = 40;
  const C = 2 * Math.PI * R;
  // Where each part starts around the ring: the lengths of the parts before it.
  const starts = parts.map((_, i) =>
    parts.slice(0, i).reduce((a, r) => a + (total === 0 ? 0 : (r.value / total) * C), 0),
  );
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      {total === 0 ? (
        <p className="chart-empty">{NO_DATA} in this range.</p>
      ) : (
        <div className="donut">
          <svg className="donut-ring" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
            <circle className="donut-track" cx="50" cy="50" r={R} />
            {parts.map((p, i) => {
              const len = (p.value / total) * C;
              const gap = parts.length > 1 ? Math.min(2.5, len / 3) : 0;
              return (
                <circle
                  key={p.key}
                  className={p.other ? 'donut-seg other' : `donut-seg s${i + 1}`}
                  cx="50"
                  cy="50"
                  r={R}
                  strokeDasharray={`${Math.max(0, len - gap)} ${C}`}
                  strokeDashoffset={-(starts[i] ?? 0)}
                />
              );
            })}
          </svg>
          <ul className="donut-legend">
            {parts.map((p, i) => (
              <li key={p.key}>
                <span
                  className={p.other ? 'chart-swatch other' : `chart-swatch s${i + 1}`}
                  aria-hidden="true"
                />
                <span className="donut-label">{p.label}</span>
                <span className="donut-value">{p.display ?? format(p.value)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </figure>
  );
}

export type StackSegment = {
  key: string;
  label: string;
  value: number;
  /** Which status colour the part uses; the label and count are always written beside it. */
  tone: 'success' | 'warning' | 'danger' | 'neutral';
};

/** One horizontal bar split into parts (for example vehicles by eligibility), with a legend of labels and counts. */
export function StackedBar({
  title,
  segments,
  format,
}: {
  title: string;
  segments: readonly StackSegment[];
  format: (value: number) => string;
}) {
  const total = segments.reduce((a, s) => a + s.value, 0);
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      {total === 0 ? (
        <p className="chart-empty">{NO_DATA} in this range.</p>
      ) : (
        <>
          <div className="stack" aria-hidden="true">
            {segments
              .filter((s) => s.value > 0)
              .map((s) => (
                <span
                  key={s.key}
                  className={`stack-seg tone-${s.tone}`}
                  style={{ flexGrow: s.value }}
                />
              ))}
          </div>
          <ul className="stack-legend">
            {segments.map((s) => (
              <li key={s.key}>
                <span className={`chart-swatch tone-${s.tone}`} aria-hidden="true" />
                <span>{s.label}</span>
                <strong>{format(s.value)}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
    </figure>
  );
}

/** A small bar beside a number in a table cell. The number stays in the cell as text; the bar only helps the eye. */
export function Meter({
  value,
  max = 100,
  children,
}: {
  value: number | null | undefined;
  max?: number;
  children: ReactNode;
}) {
  const pct =
    value === null || value === undefined || max <= 0
      ? null
      : Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <span className="meter-cell">
      {pct === null ? null : (
        <span className="meter" aria-hidden="true">
          <span className="meter-fill" style={{ width: `${pct}%` }} />
        </span>
      )}
      <span>{children}</span>
    </span>
  );
}
