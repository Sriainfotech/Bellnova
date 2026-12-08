import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AccessControlService } from '../access-control/access-control.service';
import { AuditService } from '../audit/audit.service';
import { toCsv, type CsvCell } from '../billing/csv';
import { ComplianceConsoleService } from '../fleet/compliance-console.service';
import { ComplianceService } from '../fleet/compliance.service';
import {
  ANALYTICS_TIME_ZONE,
  canOpenView,
  istDay,
  parseRange,
  percent,
  resolveRange,
  VIEW_ACCESS,
  type AnalyticsViewKey,
  type ResolvedRange,
  type ScreenViewKey,
} from './analytics-rules';
import type {
  AnalyticsAccessResponse,
  AnalyticsChannelsResponse,
  AnalyticsFinanceResponse,
  AnalyticsMeta,
  AnalyticsOperationsResponse,
  AnalyticsOverviewResponse,
  AnalyticsPartnersResponse,
  AnalyticsQualityResponse,
  AnalyticsQuery,
  AnalyticsSupplyResponse,
  CountByCodeResponse,
  QualityRowResponse,
} from './dto/analytics.dto';
import { kpi } from './kpi-definitions';
import { MetricSet } from './metric-set';
import { computeMetrics, M, type MetricRow } from './metrics';
import { RollupService } from './rollup.service';

export interface Caller {
  userId: string;
  roles: ReadonlySet<string>;
  permissions: ReadonlySet<string>;
  canReadFinance: boolean;
}

const ZONE_NOTE = 'Zones have no boundaries yet, so these figures cover all areas.';

const OFFER_LABEL: Record<string, string> = {
  ACCEPTED: 'Accepted',
  DECLINED: 'Rejected by crew',
  EXPIRED: 'Timed out',
  WITHDRAWN: 'Withdrawn',
  OFFERED: 'Waiting for an answer',
};
const CHANNEL_LABEL: Record<string, string> = {
  PATIENT: 'Patient App',
  HOSPITAL: 'Hospital Portal',
};
const METHOD_LABEL: Record<string, string> = {
  GATEWAY: 'Online payment',
  CASH: 'Cash',
  BANK_TRANSFER: 'Bank transfer',
};
const COMPLAINT_LABEL: Record<string, string> = {
  SERVICE_DELAY: 'Late arrival',
  CREW_CONDUCT: 'Crew conduct',
  BILLING: 'Billing or invoice',
  SAFETY: 'Safety',
  OTHER: 'Other',
};

/**
 * The seven analytics views (E6.01 to E6.07), their CSV exports (E6.10) and the access table (E6.12). Figures come from
 * the daily rollup for complete days and are computed live for today and for any day not rolled up yet (P6-D2), with
 * the same SQL either way. Who may open a view is decided here, on the server (P6-D1); money is left out, not zeroed,
 * for callers who may not read finance (P6-D7).
 */
@Injectable()
export class AnalyticsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly rollup: RollupService,
    private readonly access: AccessControlService,
    private readonly compliance: ComplianceService,
    private readonly consoleService: ComplianceConsoleService,
    private readonly audit: AuditService,
  ) {}

  // --- Who is asking ---------------------------------------------------------------------------

  async caller(userId: string): Promise<Caller> {
    const [permissions, roles] = await Promise.all([
      this.access.getPlatformPermissions(userId),
      this.compliance.actorRoles(this.dataSource.manager, userId),
    ]);
    return {
      userId,
      roles: new Set(roles),
      permissions,
      canReadFinance: permissions.has('platform.finance.read'),
    };
  }

  assertView(view: ScreenViewKey, caller: Caller): void {
    if (!canOpenView(view, caller.roles, caller.permissions)) {
      throw new ForbiddenException('Your role does not include this analytics view');
    }
  }

  accessFor(caller: Caller): AnalyticsAccessResponse {
    return {
      views: (Object.keys(VIEW_ACCESS) as ScreenViewKey[]).map((view) => ({
        view,
        screenId: VIEW_ACCESS[view].screenId,
        title: VIEW_ACCESS[view].title,
        allowed: canOpenView(view, caller.roles, caller.permissions),
      })),
      canReadFinance: caller.canReadFinance,
    };
  }

  // --- Range, zone and rows ----------------------------------------------------------------------

  private async prepare(
    query: AnalyticsQuery,
    now: Date = new Date(),
  ): Promise<{ rr: ResolvedRange; meta: AnalyticsMeta; set: MetricSet }> {
    const range = parseRange(query.range);
    if (range === null) throw new BadRequestException('range must be 7d, 30d or 90d');
    const rr = resolveRange(range, now);
    const zone = await this.zoneMeta(query.zone);

    const today = istDay(now);
    const complete = rr.days.filter((d) => d < today);
    const done = await this.rollup.rolledUpDays(rr.from, complete[complete.length - 1] ?? rr.from);
    const stored = complete.filter((d) => done.has(d));
    const live = rr.days.filter((d) => !stored.includes(d));

    const rows: MetricRow[] = await this.rollup.storedRows(stored);
    if (live.length > 0) {
      const first = live[0];
      const last = live[live.length - 1];
      const computed = await computeMetrics(this.dataSource, first, last);
      const wanted = new Set(live);
      rows.push(...computed.filter((r) => wanted.has(r.day)));
    }
    const meta: AnalyticsMeta = {
      range: rr.range,
      from: rr.from,
      to: rr.to,
      timeZone: ANALYTICS_TIME_ZONE,
      generatedAt: now.toISOString(),
      liveDays: live,
      zone,
    };
    return { rr, meta, set: new MetricSet(rows) };
  }

  private async zoneMeta(zoneId: string | undefined): Promise<AnalyticsMeta['zone']> {
    if (!zoneId) return { id: null, name: null, applied: false, note: null };
    const [zone] = await this.dataSource.query<{ id: string; name: string }[]>(
      `SELECT id, name FROM service_zones WHERE id = $1`,
      [zoneId],
    );
    if (!zone) throw new BadRequestException('That zone does not exist');
    return { id: zone.id, name: zone.name, applied: false, note: ZONE_NOTE };
  }

  private async names(sql: string): Promise<Map<string, string>> {
    const rows = await this.dataSource.query<{ code: string; name: string }[]>(sql);
    return new Map(rows.map((r) => [r.code, r.name]));
  }

  private counts(
    values: Map<string, number>,
    labels: Map<string, string> | Record<string, string>,
    fallback: (code: string) => string = (c) => c,
  ): CountByCodeResponse[] {
    const label = (code: string) =>
      (labels instanceof Map ? labels.get(code) : labels[code]) ?? fallback(code);
    return [...values.entries()]
      .filter(([, count]) => count > 0)
      .map(([code, count]) => ({ code, label: label(code), count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }

  // --- N-01 -----------------------------------------------------------------------------------

  async overview(caller: Caller, query: AnalyticsQuery): Promise<AnalyticsOverviewResponse> {
    this.assertView('overview', caller);
    const { rr, meta, set } = await this.prepare(query);
    const created = set.sum(M.bookingsCreated);
    const completed = set.sum(M.bookingsCompleted);
    const eligible = (await this.consoleService.liveEligibility()).filter(
      (v) => v.status === 'ELIGIBLE',
    ).length;
    const [{ n: activePartners }] = await this.dataSource.query<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM partner_profiles p
         JOIN organizations o ON o.id = p.organization_id AND o.status = 'ACTIVE'
        WHERE p.compliance_status = 'APPROVED'`,
    );
    const kpis = [
      kpi('bookings.created', created),
      kpi('bookings.completion_rate', percent(completed, created)),
      kpi('time_to_accept.median_seconds', set.median(M.acceptMedian, M.acceptSamples)),
    ];
    if (caller.canReadFinance)
      kpis.push(kpi('money.gross_booking_value_paise', set.sum(M.grossValue)));
    kpis.push(kpi('partners.active', Number(activePartners)), kpi('vehicles.eligible', eligible));

    const created$ = set.byDay(M.bookingsCreated, rr.days);
    const done$ = set.byDay(M.bookingsCompleted, rr.days);
    const categories = await this.names(`SELECT code, name FROM service_categories`);
    return {
      ...meta,
      kpis,
      series: rr.days.map((day, i) => ({
        day,
        bookings: created$[i],
        completed: done$[i],
      })),
      byCategory: this.counts(set.byDimension(M.bookingsCreated, 'category'), categories),
      byChannel: this.counts(set.byDimension(M.bookingsCreated, 'channel'), CHANNEL_LABEL),
      financeIncluded: caller.canReadFinance,
    };
  }

  // --- N-02 -----------------------------------------------------------------------------------

  async operations(caller: Caller, query: AnalyticsQuery): Promise<AnalyticsOperationsResponse> {
    this.assertView('operations', caller);
    const { rr, meta, set } = await this.prepare(query);
    const reasons = await this.names(`SELECT code, label AS name FROM cancellation_reasons`);
    const perDay = set.medianByDay(M.acceptMedian, M.acceptSamples, rr.days);
    return {
      ...meta,
      kpis: [
        kpi(
          'offers.first_acceptance',
          percent(set.sum(M.firstOffersAccepted), set.sum(M.firstOffers)),
        ),
        kpi('dispatch.reassignments', set.sum(M.reassignments)),
        kpi('incidents.escalations', set.sum(M.escalations)),
        kpi('bookings.cancelled', set.sum(M.bookingsCancelled)),
        kpi('time_to_accept.median_seconds', set.median(M.acceptMedian, M.acceptSamples)),
      ],
      series: rr.days.map((day, i) => ({
        day,
        medianSecondsToAccept: perDay[i]?.median ?? null,
        samples: perDay[i]?.samples ?? 0,
      })),
      cancellations: this.counts(set.byDimension(M.bookingsCancelled, 'reason'), reasons, (code) =>
        code === 'UNSPECIFIED' ? 'No reason recorded' : code,
      ),
      offers: this.counts(set.byDimension(M.offers, 'status'), OFFER_LABEL),
    };
  }

  // --- N-03 -----------------------------------------------------------------------------------

  async supply(caller: Caller, query: AnalyticsQuery): Promise<AnalyticsSupplyResponse> {
    this.assertView('supply', caller);
    const { meta, set } = await this.prepare(query);
    const live = await this.consoleService.liveEligibility();
    const by = (status: string) => live.filter((v) => v.status === status).length;
    const eligibility = {
      eligible: by('ELIGIBLE'),
      pendingReview: by('PENDING_REVIEW'),
      ineligible: by('INELIGIBLE'),
      blocked: by('BLOCKED'),
      total: live.length,
    };
    const categories = await this.names(
      `SELECT code, name FROM service_categories ORDER BY sort_order`,
    );
    const active = set.byDimension(M.activeVehicles, 'category');
    const utilisation = [...categories.entries()].map(([code, name]) => ({
      categoryCode: code,
      categoryName: name,
      eligibleVehicles: live.filter((v) => v.categoryCode === code && v.status === 'ELIGIBLE')
        .length,
      activeVehicleDays: active.get(code) ?? 0,
    }));
    const orgs = await this.dataSource.query<
      { id: string; name: string; status: string; pending: number }[]
    >(
      `SELECT o.id, o.name, COALESCE(p.compliance_status, 'DRAFT') AS status,
              (SELECT count(*)::int FROM compliance_documents d
                WHERE d.organization_id = o.id AND d.verification_status = 'PENDING') AS pending
         FROM organizations o LEFT JOIN partner_profiles p ON p.organization_id = o.id
        WHERE o.type = 'FLEET_PARTNER' ORDER BY o.name`,
    );
    return {
      ...meta,
      kpis: [kpi('vehicles.eligible', eligibility.eligible)],
      eligibility,
      utilisation,
      partners: orgs.map((o) => {
        const own = live.filter((v) => v.organizationId === o.id);
        return {
          organizationId: o.id,
          name: o.name,
          status: o.status,
          vehicles: own.length,
          eligibleVehicles: own.filter((v) => v.status === 'ELIGIBLE').length,
          documentsPending: Number(o.pending),
        };
      }),
    };
  }

  // --- N-04 -----------------------------------------------------------------------------------

  async partners(caller: Caller, query: AnalyticsQuery): Promise<AnalyticsPartnersResponse> {
    this.assertView('partners', caller);
    const { meta, set } = await this.prepare(query);
    const trips = set.byDimension(M.partnerTrips, 'org');
    const offers = set.byDimension(M.partnerOffers, 'org');
    const accepted = set.byDimension(M.partnerOffersAccepted, 'org');
    const ratingSum = set.byDimension(M.partnerRatingSum, 'org');
    const ratingCount = set.byDimension(M.partnerRatingCount, 'org');
    const orgs = await this.dataSource.query<{ id: string; name: string; status: string }[]>(
      `SELECT o.id, o.name, COALESCE(p.compliance_status, 'DRAFT') AS status
         FROM organizations o LEFT JOIN partner_profiles p ON p.organization_id = o.id
        WHERE o.type = 'FLEET_PARTNER'`,
    );
    const payable = new Map<string, number>();
    if (caller.canReadFinance) {
      const rows = await this.dataSource.query<{ organization_id: string; n: string }[]>(
        `SELECT organization_id, sum(amount_paise) AS n FROM ledger_entries
          WHERE account = 'PARTNER_PAYABLE' AND organization_id IS NOT NULL GROUP BY 1`,
      );
      for (const r of rows) payable.set(r.organization_id, Number(r.n));
    }
    const rows = orgs
      .map((o) => {
        const count = ratingCount.get(o.id) ?? 0;
        const row: AnalyticsPartnersResponse['partners'][number] = {
          organizationId: o.id,
          name: o.name,
          status: o.status,
          trips: trips.get(o.id) ?? 0,
          offers: offers.get(o.id) ?? 0,
          acceptancePercent: percent(accepted.get(o.id) ?? 0, offers.get(o.id) ?? 0),
          averageRating:
            count === 0 ? null : Math.round(((ratingSum.get(o.id) ?? 0) / count) * 10) / 10,
          ratingCount: count,
        };
        if (caller.canReadFinance) row.payableBalancePaise = payable.get(o.id) ?? 0;
        return row;
      })
      .sort((a, b) => b.trips - a.trips || a.name.localeCompare(b.name));
    return { ...meta, partners: rows, financeIncluded: caller.canReadFinance };
  }

  // --- N-05 -----------------------------------------------------------------------------------

  async channels(caller: Caller, query: AnalyticsQuery): Promise<AnalyticsChannelsResponse> {
    this.assertView('channels', caller);
    const { rr, meta, set } = await this.prepare(query);
    const patient = set.byDay(M.bookingsCreated, rr.days, ['channel', 'PATIENT']);
    const hospital = set.byDay(M.bookingsCreated, rr.days, ['channel', 'HOSPITAL']);
    const orgs = await this.dataSource.query<{ id: string; name: string }[]>(
      `SELECT id, name FROM organizations WHERE type = 'HOSPITAL' ORDER BY name`,
    );
    const transfers = set.byDimension(M.hospitalTransfers, 'hospital');
    const samples = set.byDimension(M.hospitalArrivalSamples, 'hospital');
    return {
      ...meta,
      series: rr.days.map((day, i) => ({
        day,
        patient: patient[i],
        hospital: hospital[i],
      })),
      hospitals: orgs.map((o) => ({
        organizationId: o.id,
        name: o.name,
        transfers: transfers.get(o.id) ?? 0,
        medianSecondsToArrive: set.median(M.hospitalArrivalMedian, M.hospitalArrivalSamples, [
          'hospital',
          o.id,
        ]),
        arrivalSamples: samples.get(o.id) ?? 0,
        onTimePercent: null,
      })),
      onTimeNote:
        'No on-time pickup target has been signed off (OQ-024), so no on-time percentage is shown. Median time to arrive is shown instead.',
    };
  }

  // --- N-06 -----------------------------------------------------------------------------------

  async finance(caller: Caller, query: AnalyticsQuery): Promise<AnalyticsFinanceResponse> {
    this.assertView('finance', caller);
    const { rr, meta, set } = await this.prepare(query);
    const collections = set.byDay(M.collections, rr.days);
    const revenue = set.byDay(M.platformRevenue, rr.days);
    const payable = set.byDay(M.partnerPayable, rr.days);
    const byMethod = set.byDimension(M.collections, 'method');
    const totalCollected = set.sum(M.collections);
    const attempts = set.byDimension(M.paymentAttempts, 'method');
    const failed = set.byDimension(M.paymentFailures, 'method');
    const methods = [...new Set([...byMethod.keys(), ...attempts.keys()])].sort();
    return {
      ...meta,
      kpis: [
        kpi('money.collections_paise', totalCollected),
        kpi('money.platform_revenue_paise', set.sum(M.platformRevenue)),
        kpi('money.partner_payable_paise', set.sum(M.partnerPayable)),
      ],
      series: rr.days.map((day, i) => ({
        day,
        collectionsPaise: collections[i],
        platformRevenuePaise: revenue[i],
        partnerPayablePaise: payable[i],
      })),
      methods: methods.map((m) => ({
        method: m,
        label: METHOD_LABEL[m] ?? m,
        collectionsPaise: byMethod.get(m) ?? 0,
        sharePercent: percent(byMethod.get(m) ?? 0, totalCollected),
      })),
      failures: methods.map((m) => ({
        method: m,
        label: METHOD_LABEL[m] ?? m,
        attempts: attempts.get(m) ?? 0,
        failed: failed.get(m) ?? 0,
        failurePercent: percent(failed.get(m) ?? 0, attempts.get(m) ?? 0),
      })),
    };
  }

  // --- N-07 -----------------------------------------------------------------------------------

  async quality(caller: Caller, query: AnalyticsQuery): Promise<AnalyticsQualityResponse> {
    this.assertView('quality', caller);
    const { meta, set } = await this.prepare(query);
    const incidentNames = await this.names(`SELECT code, name FROM incident_categories`);
    const rows = (
      created: string,
      median: string,
      samples: string,
      labels: Map<string, string> | Record<string, string>,
    ): QualityRowResponse[] => {
      const count = set.byDimension(created, 'category');
      const resolved = set.byDimension(samples, 'category');
      return [...count.keys()]
        .map((code) => ({
          code,
          label: (labels instanceof Map ? labels.get(code) : labels[code]) ?? code,
          count: count.get(code) ?? 0,
          resolved: resolved.get(code) ?? 0,
          medianTurnaroundSeconds: set.median(median, samples, ['category', code]),
        }))
        .filter((r) => r.count > 0)
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    };
    return {
      ...meta,
      kpis: [
        kpi('complaints.created', set.sum(M.complaintsCreated)),
        kpi('incidents.created', set.sum(M.incidentsCreated)),
        kpi('incidents.escalations', set.sum(M.escalations)),
      ],
      complaints: rows(
        M.complaintsCreated,
        M.complaintTurnaround,
        M.complaintTurnaroundSamples,
        COMPLAINT_LABEL,
      ),
      incidents: rows(
        M.incidentsCreated,
        M.incidentTurnaround,
        M.incidentTurnaroundSamples,
        incidentNames,
      ),
    };
  }

  // --- Export (E6.10) -------------------------------------------------------------------------

  async exportCsv(
    caller: Caller,
    view: AnalyticsViewKey,
    query: AnalyticsQuery,
  ): Promise<{ filename: string; csv: string }> {
    const data = await this.viewData(caller, view, query);
    const sheet = this.toSheet(view, data, caller.canReadFinance);
    await this.audit.record({
      action: 'analytics.exported',
      entityType: 'analytics_view',
      entityId: null,
      actorUserId: caller.userId,
      metadata: { view, range: data.range, rowCount: sheet.rows.length },
    });
    return {
      filename: `analytics-${view}-${data.from}-${data.to}.csv`,
      csv: toCsv(sheet.header, sheet.rows),
    };
  }

  private async viewData(caller: Caller, view: AnalyticsViewKey, query: AnalyticsQuery) {
    switch (view) {
      case 'overview':
        return this.overview(caller, query);
      case 'operations':
        return this.operations(caller, query);
      case 'supply':
        return this.supply(caller, query);
      case 'partners':
        return this.partners(caller, query);
      case 'channels':
        return this.channels(caller, query);
      case 'finance':
        return this.finance(caller, query);
      case 'quality':
        return this.quality(caller, query);
    }
  }

  /** One flat table per view. Finance columns are added only for callers who may read finance. */
  private toSheet(
    view: AnalyticsViewKey,
    data: Awaited<ReturnType<AnalyticsService['viewData']>>,
    finance: boolean,
  ): { header: string[]; rows: CsvCell[][] } {
    const kpiRows = (d: {
      kpis: { key: string; label: string; unit: string; value: number | null }[];
    }) => d.kpis.map((k) => ['kpi', k.label, k.unit, k.value, '']);
    const head = ['section', 'name', 'unit_or_day', 'value', 'extra'];
    switch (view) {
      case 'overview': {
        const d = data as AnalyticsOverviewResponse;
        return {
          header: head,
          rows: [
            ...kpiRows(d),
            ...d.series.flatMap((s) => [
              ['bookings_per_day', 'Bookings', s.day, s.bookings, ''],
              ['bookings_per_day', 'Completed', s.day, s.completed, ''],
            ]),
            ...d.byCategory.map((c) => ['category', c.label, 'count', c.count, c.code]),
            ...d.byChannel.map((c) => ['channel', c.label, 'count', c.count, c.code]),
          ],
        };
      }
      case 'operations': {
        const d = data as AnalyticsOperationsResponse;
        return {
          header: head,
          rows: [
            ...kpiRows(d),
            ...d.series.map((s) => [
              'median_seconds_to_accept',
              'Median',
              s.day,
              s.medianSecondsToAccept,
              s.samples,
            ]),
            ...d.cancellations.map((c) => ['cancellation', c.label, 'count', c.count, c.code]),
            ...d.offers.map((c) => ['offer', c.label, 'count', c.count, c.code]),
          ],
        };
      }
      case 'supply': {
        const d = data as AnalyticsSupplyResponse;
        return {
          header: head,
          rows: [
            ['eligibility', 'Eligible', 'count', d.eligibility.eligible, ''],
            ['eligibility', 'Pending review', 'count', d.eligibility.pendingReview, ''],
            ['eligibility', 'Ineligible', 'count', d.eligibility.ineligible, ''],
            ['eligibility', 'Blocked', 'count', d.eligibility.blocked, ''],
            ...d.utilisation.map((u) => [
              'utilisation',
              u.categoryName,
              'vehicle_days',
              u.activeVehicleDays,
              u.eligibleVehicles,
            ]),
            ...d.partners.map((p) => [
              'partner',
              p.name,
              p.status,
              p.eligibleVehicles,
              `${p.vehicles} vehicles; ${p.documentsPending} documents pending`,
            ]),
          ],
        };
      }
      case 'partners': {
        const d = data as AnalyticsPartnersResponse;
        const header = [
          'organisation',
          'status',
          'trips',
          'offers',
          'acceptance_percent',
          'average_rating',
          'rating_count',
        ];
        if (finance) header.push('payable_balance_paise');
        return {
          header,
          rows: d.partners.map((p) => {
            const row: CsvCell[] = [
              p.name,
              p.status,
              p.trips,
              p.offers,
              p.acceptancePercent,
              p.averageRating,
              p.ratingCount,
            ];
            if (finance) row.push(p.payableBalancePaise ?? 0);
            return row;
          }),
        };
      }
      case 'channels': {
        const d = data as AnalyticsChannelsResponse;
        return {
          header: head,
          rows: [
            ...d.series.flatMap((s) => [
              ['channel_per_day', 'Patient App', s.day, s.patient, ''],
              ['channel_per_day', 'Hospital Portal', s.day, s.hospital, ''],
            ]),
            ...d.hospitals.map((h) => [
              'hospital',
              h.name,
              'transfers',
              h.transfers,
              h.medianSecondsToArrive,
            ]),
          ],
        };
      }
      case 'finance': {
        const d = data as AnalyticsFinanceResponse;
        return {
          header: head,
          rows: [
            ...kpiRows(d),
            ...d.series.flatMap((s) => [
              ['collections_paise', 'Collections', s.day, s.collectionsPaise, ''],
              ['platform_revenue_paise', 'Platform fee', s.day, s.platformRevenuePaise, ''],
              ['partner_payable_paise', 'Partner payable', s.day, s.partnerPayablePaise, ''],
            ]),
            ...d.methods.map((m) => [
              'method',
              m.label,
              'collections_paise',
              m.collectionsPaise,
              m.sharePercent,
            ]),
            ...d.failures.map((m) => [
              'failure',
              m.label,
              'failure_percent',
              m.failurePercent,
              `${m.failed} of ${m.attempts}`,
            ]),
          ],
        };
      }
      case 'quality': {
        const d = data as AnalyticsQualityResponse;
        return {
          header: head,
          rows: [
            ...kpiRows(d),
            ...d.complaints.map((c) => [
              'complaint',
              c.label,
              'count',
              c.count,
              c.medianTurnaroundSeconds,
            ]),
            ...d.incidents.map((c) => [
              'incident',
              c.label,
              'count',
              c.count,
              c.medianTurnaroundSeconds,
            ]),
          ],
        };
      }
    }
  }
}
