import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { AuditService } from '../audit/audit.service';
import { toCsv } from './csv';
import type { ReportColumnResponse, ReportInfoResponse, ReportResponse } from './dto/reports.dto';

export const MAX_REPORT_ROWS = 10_000;
const MAX_SPAN_DAYS = 366;

type Row = Record<string, string | number | null>;

interface ReportDefinition extends ReportInfoResponse {
  columns: ReportColumnResponse[];
  /** SQL with $1 = timezone, $2 = from, $3 = to; returns one object per row keyed by column key. */
  sql: string;
}

const col = (key: string, label: string, kind: string): ReportColumnResponse => ({
  key,
  label,
  kind,
});

const REPORTS: ReportDefinition[] = [
  {
    key: 'gst',
    title: 'GST summary',
    description:
      'Every invoice issued in the period with its taxable amount, tax and total. The tax comes from the tariff in force when the invoice was issued.',
    columns: [
      col('invoice_number', 'Invoice', 'text'),
      col('issued_on', 'Issued', 'date'),
      col('booking_reference', 'Booking', 'text'),
      col('payer_type', 'Payer', 'text'),
      col('taxable_paise', 'Taxable', 'paise'),
      col('tax_paise', 'Tax', 'paise'),
      col('pass_through_paise', 'Pass-through', 'paise'),
      col('total_paise', 'Total', 'paise'),
    ],
    sql: `SELECT i.number AS invoice_number,
                (i.issued_at AT TIME ZONE $1)::date::text AS issued_on,
                b.reference AS booking_reference,
                i.payer_type,
                i.taxable_paise::bigint AS taxable_paise,
                i.tax_paise::bigint AS tax_paise,
                i.pass_through_paise::bigint AS pass_through_paise,
                i.total_paise::bigint AS total_paise
           FROM invoices i JOIN bookings b ON b.id = i.booking_id
          WHERE (i.issued_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date
          ORDER BY i.issued_at, i.number`,
  },
  {
    key: 'revenue-by-category',
    title: 'Revenue by service category',
    description:
      'Platform revenue posted to the ledger in the period, grouped by the service category of the booking.',
    columns: [
      col('service_category', 'Service category', 'text'),
      col('entries', 'Ledger entries', 'count'),
      col('revenue_paise', 'Platform revenue', 'paise'),
    ],
    sql: `SELECT b.service_category_code AS service_category,
                count(*)::bigint AS entries,
                sum(e.amount_paise)::bigint AS revenue_paise
           FROM ledger_entries e JOIN bookings b ON b.id = e.booking_id
          WHERE e.account = 'PLATFORM_REVENUE'
            AND (e.occurred_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date
          GROUP BY b.service_category_code
          ORDER BY b.service_category_code`,
  },
  {
    key: 'partner-payables',
    title: 'Partner payables',
    description:
      'For each partner: what the ledger added to what is owed to them in the period, and the balance owed at the end of the period.',
    columns: [
      col('partner', 'Partner', 'text'),
      col('movement_paise', 'Movement in the period', 'paise'),
      col('balance_at_end_paise', 'Owed at the end of the period', 'paise'),
    ],
    sql: `SELECT o.name AS partner,
                COALESCE(sum(e.amount_paise) FILTER (
                  WHERE (e.occurred_at AT TIME ZONE $1)::date >= $2::date), 0)::bigint AS movement_paise,
                COALESCE(sum(e.amount_paise), 0)::bigint AS balance_at_end_paise
           FROM ledger_entries e JOIN organizations o ON o.id = e.organization_id
          WHERE e.account = 'PARTNER_PAYABLE'
            AND (e.occurred_at AT TIME ZONE $1)::date <= $3::date
          GROUP BY o.id, o.name
          ORDER BY o.name`,
  },
  {
    key: 'payment-failures',
    title: 'Payment failures',
    description: 'Gateway payments that failed in the period, with the reason the gateway gave.',
    columns: [
      col('failed_on', 'Failed', 'date'),
      col('booking_reference', 'Booking', 'text'),
      col('method', 'Method', 'text'),
      col('amount_paise', 'Amount', 'paise'),
      col('failure_reason', 'Reason', 'text'),
    ],
    sql: `SELECT (p.created_at AT TIME ZONE $1)::date::text AS failed_on,
                b.reference AS booking_reference,
                p.method,
                p.amount_paise::bigint AS amount_paise,
                p.failure_reason
           FROM payments p JOIN bookings b ON b.id = p.booking_id
          WHERE p.status = 'FAILED'
            AND (p.created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date
          ORDER BY p.created_at, p.id`,
  },
];

const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar day: 2026-02-30 matches the pattern but is not a date. */
const isRealDate = (value: string): boolean => {
  if (!ISO.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
};
const dayNumber = (iso: string): number => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);

/**
 * Finance reports (E5.17, E5.18, F-09): four standard reports over a period, as JSON or an RFC 4180 CSV
 * with a formula guard. Every generation is audited (who, which report, which period, how many rows).
 * Money columns are whole paise.
 */
@Injectable()
export class FinanceReportsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly audit: AuditService,
  ) {}

  list(): ReportInfoResponse[] {
    return REPORTS.map(({ key, title, description }) => ({ key, title, description }));
  }

  async generate(
    key: string,
    from: string,
    to: string,
    format: 'json' | 'csv',
    actorUserId: string,
  ): Promise<{ report: ReportResponse; csv: string | null }> {
    const definition = REPORTS.find((r) => r.key === key);
    if (!definition) throw new NotFoundException(`There is no report called ${key}`);
    if (!isRealDate(from) || !isRealDate(to)) {
      throw new BadRequestException('from and to must be dates written YYYY-MM-DD');
    }
    if (to < from) throw new BadRequestException('The period cannot end before it starts');
    if (dayNumber(to) - dayNumber(from) + 1 > MAX_SPAN_DAYS) {
      throw new BadRequestException(`A report covers at most ${MAX_SPAN_DAYS} days`);
    }

    const timeZone = this.config.get('COMPLIANCE_TIMEZONE', { infer: true });
    const raw = await this.dataSource.query<Row[]>(
      `${definition.sql} LIMIT ${MAX_REPORT_ROWS + 1}`,
      [timeZone, from, to],
    );
    const complete = raw.length <= MAX_REPORT_ROWS;
    const rows = raw.slice(0, MAX_REPORT_ROWS).map((r) => {
      const out: Row = {};
      for (const c of definition.columns) {
        const value = r[c.key] ?? null;
        out[c.key] =
          c.kind === 'paise' || c.kind === 'count'
            ? value === null
              ? null
              : Number(value)
            : value;
      }
      return out;
    });
    const [{ placeholder }] = await this.dataSource.query<{ placeholder: boolean }[]>(
      `SELECT EXISTS (SELECT 1 FROM tariff_plans WHERE status = 'ACTIVE' AND is_placeholder) AS placeholder`,
    );

    await this.audit.record({
      action: 'finance.report_generated',
      entityType: 'finance_report',
      entityId: null,
      actorUserId,
      metadata: { report: key, from, to, format, rowCount: rows.length, complete },
    });

    const report: ReportResponse = {
      key,
      title: definition.title,
      from,
      to,
      generatedAt: new Date().toISOString(),
      placeholder,
      columns: definition.columns,
      rows,
      complete,
    };
    const csv =
      format === 'csv'
        ? toCsv(
            definition.columns.map((c) => c.key),
            rows.map((r) => definition.columns.map((c) => r[c.key] ?? null)),
          )
        : null;
    return { report, csv };
  }
}
