'use client';

import { DataTable, Notice, StatGrid, StatTile } from '@bellnova/ui';
import { unwrap } from '@/api/errors';
import type { ApiClient } from '@/api/client';
import { formatMoney } from '@/finance/labels';
import { PlaceholderBanner } from '@/finance/parts';
import {
  BreakdownBars,
  Meter,
  MultiTrendChart,
  ShareDonut,
  StackedBar,
  TrendChart,
} from './charts';
import { AnalyticsView, KpiGrid, type ViewQuery } from './frame';
import { formatCount, formatDuration, formatPercent, formatRating, NO_DATA } from './labels';

/**
 * N-01 to N-07. Every figure, label and definition comes from the API; these screens only lay them out, with
 * a chart for the shape over time and a table or list for the exact numbers.
 */

// Each loader is a module-level function, so useResource does not refetch on every render.
const loadOverview = async (api: ApiClient, query: ViewQuery) =>
  unwrap(await api.GET('/api/v1/analytics/overview', { params: { query } }));
const loadOperations = async (api: ApiClient, query: ViewQuery) =>
  unwrap(await api.GET('/api/v1/analytics/operations', { params: { query } }));
const loadSupply = async (api: ApiClient, query: ViewQuery) =>
  unwrap(await api.GET('/api/v1/analytics/supply', { params: { query } }));
const loadPartners = async (api: ApiClient, query: ViewQuery) =>
  unwrap(await api.GET('/api/v1/analytics/partners', { params: { query } }));
const loadChannels = async (api: ApiClient, query: ViewQuery) =>
  unwrap(await api.GET('/api/v1/analytics/channels', { params: { query } }));
const loadFinance = async (api: ApiClient, query: ViewQuery) =>
  unwrap(await api.GET('/api/v1/analytics/finance', { params: { query } }));
const loadQuality = async (api: ApiClient, query: ViewQuery) =>
  unwrap(await api.GET('/api/v1/analytics/quality', { params: { query } }));

/** N-01 */
export function OverviewScreen() {
  return (
    <AnalyticsView screenId="N-01" view="overview" load={loadOverview}>
      {(data) => (
        <>
          <p>
            How many people asked for an ambulance, how many trips were completed and how quickly
            crews responded.
          </p>
          {!data.financeIncluded ? (
            <Notice kind="info" role="status">
              Money figures are not shown for your role.
            </Notice>
          ) : null}
          <KpiGrid
            kpis={data.kpis}
            trends={{ 'bookings.created': data.series.map((s) => s.bookings) }}
          />
          <MultiTrendChart
            title="Bookings and completed trips per day"
            kind="bars"
            format={formatCount}
            series={[
              {
                key: 'bookings',
                label: 'Bookings',
                points: data.series.map((s) => ({ day: s.day, value: s.bookings })),
              },
              {
                key: 'completed',
                label: 'Completed trips',
                points: data.series.map((s) => ({ day: s.day, value: s.completed })),
              },
            ]}
          />
          <div className="viz-grid">
            <ShareDonut
              title="Bookings by service category"
              rows={data.byCategory.map((r) => ({ key: r.code, label: r.label, value: r.count }))}
              format={formatCount}
            />
            <ShareDonut
              title="Bookings by channel"
              rows={data.byChannel.map((r) => ({ key: r.code, label: r.label, value: r.count }))}
              format={formatCount}
            />
          </div>
        </>
      )}
    </AnalyticsView>
  );
}

/** N-02 */
export function OperationsScreen() {
  return (
    <AnalyticsView screenId="N-02" view="operations" load={loadOperations}>
      {(data) => (
        <>
          <p>
            How dispatch is going: how fast crews accept, how often a trip is handed on, and why
            bookings are cancelled.
          </p>
          <KpiGrid
            kpis={data.kpis}
            trends={{
              'time_to_accept.median_seconds': data.series.map((s) => s.medianSecondsToAccept),
            }}
          />
          <TrendChart
            title="Median time to accept, per day"
            valueHeading="Median time to accept"
            noteHeading="Trips measured"
            points={data.series.map((s) => ({
              day: s.day,
              value: s.medianSecondsToAccept,
              note: String(s.samples),
            }))}
            format={formatDuration}
          />
          <BreakdownBars
            title="Cancellations by reason"
            rows={data.cancellations.map((r) => ({ key: r.code, label: r.label, value: r.count }))}
            format={formatCount}
          />
          <ShareDonut
            title="Offers by outcome"
            rows={data.offers.map((r) => ({ key: r.code, label: r.label, value: r.count }))}
            format={formatCount}
          />
        </>
      )}
    </AnalyticsView>
  );
}

/** N-03 */
export function SupplyScreen() {
  return (
    <AnalyticsView screenId="N-03" view="supply" load={loadSupply}>
      {(data) => (
        <>
          <p>
            Which vehicles can take a call right now, and how much of the fleet is working. Being
            eligible is not the same as being available.
          </p>
          <KpiGrid kpis={data.kpis} />
          <h2 id="an-eligibility">Vehicles right now</h2>
          <StackedBar
            title="Vehicles by eligibility"
            format={formatCount}
            segments={[
              {
                key: 'eligible',
                label: 'Eligible',
                value: data.eligibility.eligible,
                tone: 'success',
              },
              {
                key: 'pending',
                label: 'Pending review',
                value: data.eligibility.pendingReview,
                tone: 'warning',
              },
              {
                key: 'ineligible',
                label: 'Not eligible',
                value: data.eligibility.ineligible,
                tone: 'neutral',
              },
              { key: 'blocked', label: 'Blocked', value: data.eligibility.blocked, tone: 'danger' },
            ]}
          />
          <StatGrid>
            <StatTile label="Eligible" value={formatCount(data.eligibility.eligible)} />
            <StatTile label="Pending review" value={formatCount(data.eligibility.pendingReview)} />
            <StatTile label="Not eligible" value={formatCount(data.eligibility.ineligible)} />
            <StatTile label="Blocked" value={formatCount(data.eligibility.blocked)} />
            <StatTile label="All vehicles" value={formatCount(data.eligibility.total)} />
          </StatGrid>
          <h2 id="an-utilisation">Categories</h2>
          <DataTable caption="Vehicle use by service category">
            <thead>
              <tr>
                <th scope="col">Category</th>
                <th scope="col">Eligible now</th>
                <th scope="col">Vehicle-days with a trip</th>
              </tr>
            </thead>
            <tbody>
              {data.utilisation.map((r) => (
                <tr key={r.categoryCode}>
                  <th scope="row">{r.categoryName}</th>
                  <td>{formatCount(r.eligibleVehicles)}</td>
                  <td>{formatCount(r.activeVehicleDays)}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          <h2 id="an-partner-health">Partners</h2>
          <DataTable caption="Fleet partners and their vehicles">
            <thead>
              <tr>
                <th scope="col">Partner</th>
                <th scope="col">Status</th>
                <th scope="col">Vehicles</th>
                <th scope="col">Eligible</th>
                <th scope="col">Documents waiting</th>
              </tr>
            </thead>
            <tbody>
              {data.partners.map((r) => (
                <tr key={r.organizationId}>
                  <th scope="row">{r.name}</th>
                  <td>{r.status}</td>
                  <td>{formatCount(r.vehicles)}</td>
                  <td>{formatCount(r.eligibleVehicles)}</td>
                  <td>{formatCount(r.documentsPending)}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </>
      )}
    </AnalyticsView>
  );
}

/** N-04 */
export function PartnersScreen() {
  return (
    <AnalyticsView screenId="N-04" view="partners" load={loadPartners}>
      {(data) => (
        <>
          <p>
            How each fleet partner is doing: trips, how often they accept an offer, and how patients
            rate them.
          </p>
          {!data.financeIncluded ? (
            <Notice kind="info" role="status">
              The balance owed to each partner is not shown for your role.
            </Notice>
          ) : null}
          <DataTable caption="Partner performance figures">
            <thead>
              <tr>
                <th scope="col">Partner</th>
                <th scope="col">Status</th>
                <th scope="col">Trips</th>
                <th scope="col">Offers</th>
                <th scope="col">Accepted</th>
                <th scope="col">Rating</th>
                {data.financeIncluded ? <th scope="col">Owed to partner</th> : null}
              </tr>
            </thead>
            <tbody>
              {data.partners.length === 0 ? (
                <tr>
                  <td colSpan={data.financeIncluded ? 7 : 6}>No partners yet.</td>
                </tr>
              ) : (
                data.partners.map((r) => (
                  <tr key={r.organizationId}>
                    <th scope="row">{r.name}</th>
                    <td>{r.status}</td>
                    <td>{formatCount(r.trips)}</td>
                    <td>{formatCount(r.offers)}</td>
                    <td>
                      <Meter value={r.acceptancePercent}>
                        {formatPercent(r.acceptancePercent)}
                      </Meter>
                    </td>
                    <td>
                      <Meter value={r.averageRating} max={5}>
                        {formatRating(r.averageRating)}
                        {r.ratingCount > 0 ? ` (${formatCount(r.ratingCount)})` : ''}
                      </Meter>
                    </td>
                    {data.financeIncluded ? (
                      <td>{formatMoney(r.payableBalancePaise ?? null)}</td>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
        </>
      )}
    </AnalyticsView>
  );
}

/** N-05 */
export function ChannelsScreen() {
  return (
    <AnalyticsView screenId="N-05" view="channels" load={loadChannels}>
      {(data) => (
        <>
          <p>Where bookings come from, and how hospital transfers are going.</p>
          <MultiTrendChart
            title="Bookings per day, by channel"
            kind="bars"
            format={formatCount}
            series={[
              {
                key: 'patient',
                label: 'Patient app',
                points: data.series.map((s) => ({ day: s.day, value: s.patient })),
              },
              {
                key: 'hospital',
                label: 'Hospital portal',
                points: data.series.map((s) => ({ day: s.day, value: s.hospital })),
              },
            ]}
          />
          <h2 id="an-hospitals">Hospitals</h2>
          <Notice kind="info" role="status">
            {data.onTimeNote}
          </Notice>
          <DataTable caption="Hospital transfer figures">
            <thead>
              <tr>
                <th scope="col">Hospital</th>
                <th scope="col">Transfers</th>
                <th scope="col">Median time to arrive</th>
                <th scope="col">On time</th>
              </tr>
            </thead>
            <tbody>
              {data.hospitals.length === 0 ? (
                <tr>
                  <td colSpan={4}>No hospital transfers in this range.</td>
                </tr>
              ) : (
                data.hospitals.map((r) => (
                  <tr key={r.organizationId}>
                    <th scope="row">{r.name}</th>
                    <td>{formatCount(r.transfers)}</td>
                    <td>
                      {formatDuration(r.medianSecondsToArrive)}
                      {r.arrivalSamples > 0 ? ` (${formatCount(r.arrivalSamples)} trips)` : ''}
                    </td>
                    <td>
                      {r.onTimePercent === null ? (
                        'Not measured'
                      ) : (
                        <Meter value={r.onTimePercent}>{formatPercent(r.onTimePercent)}</Meter>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
        </>
      )}
    </AnalyticsView>
  );
}

/** N-06 */
export function FinanceAnalyticsScreen() {
  return (
    <AnalyticsView screenId="N-06" view="finance" load={loadFinance}>
      {(data) => (
        <>
          <p>
            What was collected, what the platform keeps, what is owed to partners, and how often
            payments fail. Amounts are in rupees; the system keeps whole paise.
          </p>
          <PlaceholderBanner>
            Fares, tax and fees have not been signed off (OQ-020), so these figures are only as good
            as the values behind them. Do not use them for real billing or filing.
          </PlaceholderBanner>
          <KpiGrid
            kpis={data.kpis}
            trends={{
              'money.collections_paise': data.series.map((s) => s.collectionsPaise),
              'money.platform_revenue_paise': data.series.map((s) => s.platformRevenuePaise),
            }}
          />
          <TrendChart
            title="Collected per day"
            kind="bars"
            valueHeading="Collected"
            points={data.series.map((s) => ({ day: s.day, value: s.collectionsPaise }))}
            format={(v) => formatMoney(v)}
          />
          <TrendChart
            title="Platform revenue per day"
            kind="bars"
            valueHeading="Platform revenue"
            points={data.series.map((s) => ({ day: s.day, value: s.platformRevenuePaise }))}
            format={(v) => formatMoney(v)}
          />
          <ShareDonut
            title="Collected by payment method"
            rows={data.methods.map((m) => ({
              key: m.method,
              label: m.label,
              value: m.collectionsPaise,
              display: `${formatMoney(m.collectionsPaise)} · ${m.sharePercent === null ? NO_DATA : formatPercent(m.sharePercent)}`,
            }))}
            format={(v) => formatMoney(v)}
          />
          <h2 id="an-failures">Failed payments</h2>
          <DataTable caption="Payment failure figures by method">
            <thead>
              <tr>
                <th scope="col">Method</th>
                <th scope="col">Attempts</th>
                <th scope="col">Failed</th>
                <th scope="col">Failure rate</th>
              </tr>
            </thead>
            <tbody>
              {data.failures.map((f) => (
                <tr key={f.method}>
                  <th scope="row">{f.label}</th>
                  <td>{formatCount(f.attempts)}</td>
                  <td>{formatCount(f.failed)}</td>
                  <td>
                    <Meter value={f.failurePercent}>{formatPercent(f.failurePercent)}</Meter>
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </>
      )}
    </AnalyticsView>
  );
}

/** N-07 */
export function QualityScreen() {
  const table = (
    caption: string,
    rows: {
      code: string;
      label: string;
      count: number;
      resolved: number;
      medianTurnaroundSeconds: number | null;
    }[],
  ) => (
    <DataTable caption={caption}>
      <thead>
        <tr>
          <th scope="col">Category</th>
          <th scope="col">Raised</th>
          <th scope="col">Resolved</th>
          <th scope="col">Median time to resolve</th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td colSpan={4}>None in this range.</td>
          </tr>
        ) : (
          rows.map((r) => (
            <tr key={r.code}>
              <th scope="row">{r.label}</th>
              <td>{formatCount(r.count)}</td>
              <td>{formatCount(r.resolved)}</td>
              <td>{formatDuration(r.medianTurnaroundSeconds)}</td>
            </tr>
          ))
        )}
      </tbody>
    </DataTable>
  );
  return (
    <AnalyticsView screenId="N-07" view="quality" load={loadQuality}>
      {(data) => (
        <>
          <p>
            How patients rate trips and how complaints and incidents are being handled. Counts only:
            no complaint text is shown here.
          </p>
          <KpiGrid kpis={data.kpis} />
          <h2 id="an-complaints">Complaints</h2>
          {table('Complaint figures by category', data.complaints)}
          <h2 id="an-incidents">Incidents</h2>
          {table('Incident figures by category', data.incidents)}
        </>
      )}
    </AnalyticsView>
  );
}
