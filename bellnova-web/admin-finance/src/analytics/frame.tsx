'use client';

import { Button, Icon, Notice, StatGrid, StatTile, TextField, type IconName } from '@bellnova/ui';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import { unwrap } from '@/api/errors';
import type { ApiClient } from '@/api/client';
import type { components } from '@/api/schema';
import { useSession } from '@/auth/session-provider';
import { screenById, type ScreenDef } from '@/screens/registry';
import { ErrorNotice } from '@/ui/error-notice';
import { AccessDenied } from '@/ui/screen-frame';
import { useResource } from '@/ui/use-resource';
import { Sparkline } from './charts';
import './analytics.css';
import {
  formatKpi,
  isRange,
  RANGE_LABEL,
  RANGES,
  shortDay,
  viewQuery,
  type Kpi,
  type Range,
} from './labels';

export type Access = components['schemas']['AnalyticsAccessResponse'];
type Zone = components['schemas']['ServiceZoneResponse'];
/** The fields every analytics response starts with (the view responses inherit them, so none is named). */
type Meta = Pick<
  components['schemas']['AnalyticsOverviewResponse'],
  'range' | 'from' | 'to' | 'timeZone' | 'generatedAt' | 'liveDays' | 'zone'
>;

export type ViewQuery = { range: Range; zone?: string };

/** What the API says the caller may open (E6.12). The backend still refuses anything else. */
export function useAnalyticsAccess() {
  const { api } = useSession();
  const fetchAccess = useCallback(
    async () => unwrap(await api.GET('/api/v1/analytics/access')),
    [api],
  );
  return useResource<Access>(fetchAccess);
}

/** The range and zone chosen on this screen, kept in the address so a saved view can reopen with them. */
export function useViewFilters(): {
  range: Range;
  zone: string | null;
  set: (next: { range?: Range; zone?: string | null }) => void;
} {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const rawRange = params.get('range');
  const range: Range = isRange(rawRange) ? rawRange : '30d';
  const zone = params.get('zone');
  const set = (next: { range?: Range; zone?: string | null }) => {
    const query = viewQuery(next.range ?? range, next.zone === undefined ? zone : next.zone);
    router.replace(`${pathname}${query}`);
  };
  return { range, zone, set };
}

/** The links to the other analytics screens this person may open. */
function AnalyticsNav({
  access,
  current,
  query,
}: {
  access: Access;
  current: string;
  query: string;
}) {
  return (
    <nav aria-label="Analytics screens">
      <ul className="analytics-nav">
        {access.views
          .filter((v) => v.allowed)
          .map((v) => {
            const target = screenById(v.screenId);
            if (!target) return null;
            return (
              <li key={v.screenId}>
                <Link
                  href={`${target.route}${query}`}
                  aria-current={v.screenId === current ? 'page' : undefined}
                >
                  {v.title}
                </Link>
              </li>
            );
          })}
      </ul>
    </nav>
  );
}

/** Range and zone pickers. Zones are optional: a role that cannot list them simply sees none. */
export function FilterBar({
  range,
  zone,
  onChange,
}: {
  range: Range;
  zone: string | null;
  onChange: (next: { range?: Range; zone?: string | null }) => void;
}) {
  const { api } = useSession();
  const fetchZones = useCallback(async (): Promise<Zone[]> => {
    try {
      return unwrap(await api.GET('/api/v1/config/service-zones'));
    } catch {
      return [];
    }
  }, [api]);
  const zones = useResource(fetchZones);
  return (
    <div className="analytics-controls">
      <div className="field">
        <label htmlFor="an-range">Period</label>
        <select
          id="an-range"
          value={range}
          onChange={(e) => onChange({ range: e.target.value as Range })}
        >
          {RANGES.map((r) => (
            <option key={r} value={r}>
              {RANGE_LABEL[r]}
            </option>
          ))}
        </select>
      </div>
      {zones.data && zones.data.length > 0 ? (
        <div className="field">
          <label htmlFor="an-zone">Service zone</label>
          <select
            id="an-zone"
            value={zone ?? ''}
            onChange={(e) => onChange({ zone: e.target.value || null })}
          >
            <option value="">All zones</option>
            {zones.data.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
    </div>
  );
}

function downloadText(text: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Download the CSV of one view for a range. The export is recorded in the audit log by the backend. */
export async function downloadView(
  api: ApiClient,
  view: string,
  range: Range,
  zone: string | null,
) {
  const text = unwrap(
    await api.GET('/api/v1/analytics/export/{view}', {
      params: { path: { view }, query: { range, ...(zone ? { zone } : {}) } },
      parseAs: 'text',
    }),
  ) as unknown as string;
  const name = `analytics-${view}-${range}.csv`;
  downloadText(text, name);
  return name;
}

function Tools({
  screen,
  view,
  range,
  zone,
}: {
  screen: ScreenDef;
  view: string;
  range: Range;
  zone: string | null;
}) {
  const { api } = useSession();
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const [busy, setBusy] = useState<'csv' | 'save' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function csv() {
    setBusy('csv');
    setError(null);
    setNotice(null);
    try {
      setNotice(`Downloaded ${await downloadView(api, view, range, zone)}.`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy('save');
    setError(null);
    setNotice(null);
    try {
      unwrap(
        await api.POST('/api/v1/analytics/saved-views', {
          body: {
            screenId: screen.id,
            name: name.trim(),
            filters: { range, ...(zone ? { zone } : {}) },
            shared,
          },
        }),
      );
      setNotice(`Saved “${name.trim()}”. Find it under Reports & exports.`);
      setName('');
      setShared(false);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <p>
        <Button variant="secondary" onClick={() => void csv()} disabled={busy !== null}>
          {busy === 'csv' ? 'Preparing…' : 'Download CSV'}
        </Button>
      </p>
      <details className="analytics-save">
        <summary>Save this view</summary>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
          noValidate
        >
          <TextField
            label="Name for this view"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            hint={`Keeps ${RANGE_LABEL[range].toLowerCase()}${zone ? ' and the chosen zone' : ''} for ${screen.title}.`}
          />
          <div className="field">
            <label>
              <input
                type="checkbox"
                checked={shared}
                onChange={(e) => setShared(e.target.checked)}
              />{' '}
              Let others who may open this screen see it
            </label>
          </div>
          <Button type="submit" disabled={busy !== null || name.trim() === ''}>
            {busy === 'save' ? 'Saving…' : 'Save view'}
          </Button>
        </form>
      </details>
      {notice ? (
        <Notice kind="success" role="status">
          {notice}
        </Notice>
      ) : null}
      <ErrorNotice error={error} />
    </>
  );
}

/** The sentences under the filters: the time zone, a partial today, and a zone that cannot narrow the figures yet. */
export function MetaNotes({ meta }: { meta: Meta }) {
  const live = meta.liveDays.filter((d) => d !== meta.to);
  return (
    <>
      <p>
        <small>
          {shortDay(meta.from)} to {shortDay(meta.to)}, in Indian Standard Time (IST). The last day,{' '}
          {shortDay(meta.to)}, is still in progress.
          {live.length > 0
            ? ` ${live.length} earlier ${live.length === 1 ? 'day was' : 'days were'} worked out live because ${live.length === 1 ? 'it has' : 'they have'} not been summarised yet.`
            : ''}
        </small>
      </p>
      {meta.zone.id && meta.zone.note ? (
        <Notice kind="warning" role="status">
          <strong>{meta.zone.name ?? 'This zone'}: figures are not narrowed.</strong>{' '}
          {meta.zone.note}
        </Notice>
      ) : null}
    </>
  );
}

/** A small icon per headline figure: decoration that helps the eye find the one it wants. */
const KPI_ICONS: Record<string, IconName> = {
  'bookings.created': 'clipboard',
  'bookings.completion_rate': 'check',
  'bookings.cancelled': 'close',
  'time_to_accept.median_seconds': 'activity',
  'money.gross_booking_value_paise': 'wallet',
  'money.collections_paise': 'banknote',
  'money.platform_revenue_paise': 'trend',
  'money.partner_payable_paise': 'building',
  'partners.active': 'building',
  'vehicles.eligible': 'ambulance',
  'dispatch.reassignments': 'route',
  'incidents.escalations': 'shield',
  'incidents.created': 'shield',
  'complaints.created': 'bell',
};

/**
 * Headline figures, with the plain-language definition of each one a click away. `trends` holds, for the figures
 * the API also gives as a daily series, those real daily values: they are drawn as a small trend line and nothing
 * else is invented.
 */
export function KpiGrid({
  kpis,
  trends,
}: {
  kpis: readonly Kpi[];
  trends?: Record<string, readonly (number | null)[]>;
}) {
  return (
    <>
      <StatGrid>
        {kpis.map((k) => {
          const icon = KPI_ICONS[k.key];
          const series = trends?.[k.key];
          return (
            <StatTile
              key={k.key}
              label={k.label}
              value={formatKpi(k)}
              icon={icon ? <Icon name={icon} size={16} /> : undefined}
              visual={series ? <Sparkline points={series} /> : undefined}
            />
          );
        })}
      </StatGrid>
      <details className="chart-table">
        <summary>How these figures are defined</summary>
        <dl className="analytics-definitions">
          {kpis.map((k) => (
            <div key={k.key}>
              <dt>{k.label}</dt>
              <dd>{k.definition}</dd>
            </div>
          ))}
        </dl>
      </details>
    </>
  );
}

/**
 * The shared shell of N-01 to N-07: checks with the API that this person may open the screen (the backend
 * enforces it as well), draws the filters, loads the view, and hands the figures to `children`.
 * `children` returns the body of the screen.
 */
export function AnalyticsView<T extends Meta>({
  screenId,
  view,
  load,
  children,
  exportable = true,
}: {
  screenId: string;
  view: string;
  load: (api: ApiClient, query: ViewQuery) => Promise<T>;
  children: (data: T) => ReactNode;
  exportable?: boolean;
}) {
  const screen = screenById(screenId) as ScreenDef;
  const access = useAnalyticsAccess();
  const { range, zone, set } = useViewFilters();
  const allowed = access.data?.views.find((v) => v.screenId === screenId)?.allowed;

  if (allowed === false) return <AccessDenied screen={screen} />;
  return (
    <>
      {access.data ? (
        <AnalyticsNav access={access.data} current={screenId} query={viewQuery(range, zone)} />
      ) : null}
      <ErrorNotice error={access.error} />
      <FilterBar range={range} zone={zone} onChange={set} />
      {access.data && allowed ? (
        <Loaded
          key={`${range}|${zone ?? ''}`}
          view={view}
          load={load}
          range={range}
          zone={zone}
          screen={screen}
          exportable={exportable}
        >
          {children}
        </Loaded>
      ) : access.error ? null : (
        <p role="status">Loading…</p>
      )}
    </>
  );
}

function Loaded<T extends Meta>({
  view,
  load,
  range,
  zone,
  screen,
  exportable,
  children,
}: {
  view: string;
  load: (api: ApiClient, query: ViewQuery) => Promise<T>;
  range: Range;
  zone: string | null;
  screen: ScreenDef;
  exportable: boolean;
  children: (data: T) => ReactNode;
}) {
  const { api } = useSession();
  const fetcher = useCallback(
    () => load(api, { range, ...(zone ? { zone } : {}) }),
    [api, load, range, zone],
  );
  const { data, error } = useResource(fetcher);
  if (!data) {
    return (
      <>
        <ErrorNotice error={error} />
        {error ? null : <p role="status">Loading the figures…</p>}
      </>
    );
  }
  return (
    <>
      <MetaNotes meta={data} />
      {exportable ? <Tools screen={screen} view={view} range={range} zone={zone} /> : null}
      {children(data)}
    </>
  );
}
