import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, QueryFailedError } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { AuditService } from '../audit/audit.service';
import { todayIn } from '../fleet/compliance-rules';
import { HospitalInvoice, HospitalInvoiceLine } from './billing.entities';
import { fiscalYear } from './billing.service';
import type { HospitalCandidateResponse } from './dto/finance-console.dto';
import { nextDocumentNumber } from './document-numbers';
import { periodProblem, periodsOverlap } from './finance-rules';
import { PaymentsService } from './payments.service';

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof QueryFailedError &&
  (error.driverError as { code?: string } | undefined)?.code === '23505';

export interface HospitalInvoiceView {
  id: string;
  number: string | null;
  hospitalOrganizationId: string;
  hospitalName: string;
  periodStart: string;
  periodEnd: string;
  status: HospitalInvoice['status'];
  totalPaise: number;
  tripCount: number;
  paidReference: string | null;
  createdAt: string;
  issuedAt: string | null;
  paidAt: string | null;
}

/**
 * Institutional (hospital) invoices (E4.29 to E4.32, P4-D10). A hospital's ON_CREDIT trips are billed
 * together for a period. Each line points to a booking and its invoice by id; nothing about the trip is
 * copied. Recording the hospital's payment posts one bank-transfer payment per booking, so the ledger and
 * every booking's own payment status stay right without a second path to the money.
 */
@Injectable()
export class HospitalInvoicesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly audit: AuditService,
    private readonly payments: PaymentsService,
  ) {}

  private get timeZone(): string {
    return this.config.get('COMPLIANCE_TIMEZONE', { infer: true });
  }

  async list(query: {
    page: number;
    pageSize: number;
    status?: string;
    hospitalOrganizationId?: string;
  }): Promise<{ items: HospitalInvoiceView[]; page: number; pageSize: number; total: number }> {
    const params: unknown[] = [];
    const where: string[] = [];
    if (query.status) {
      params.push(query.status);
      where.push(`h.status = $${params.length}`);
    }
    if (query.hospitalOrganizationId) {
      params.push(query.hospitalOrganizationId);
      where.push(`h.hospital_organization_id = $${params.length}`);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [{ total }] = await this.dataSource.query<{ total: number }[]>(
      `SELECT count(*)::int AS total FROM hospital_invoices h ${clause}`,
      params,
    );
    const rows = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT h.*, h.period_start::text AS period_start, h.period_end::text AS period_end,
              o.name AS hospital_name,
              (SELECT count(*)::int FROM hospital_invoice_lines l WHERE l.hospital_invoice_id = h.id) AS trip_count
         FROM hospital_invoices h JOIN organizations o ON o.id = h.hospital_organization_id
         ${clause}
        ORDER BY h.created_at DESC, h.id
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
      params,
    );
    return {
      items: rows.map((r) => this.view(r)),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async get(id: string): Promise<HospitalInvoiceView & { lines: HospitalInvoiceLine[] }> {
    const [row] = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT h.*, h.period_start::text AS period_start, h.period_end::text AS period_end,
              o.name AS hospital_name,
              (SELECT count(*)::int FROM hospital_invoice_lines l WHERE l.hospital_invoice_id = h.id) AS trip_count
         FROM hospital_invoices h JOIN organizations o ON o.id = h.hospital_organization_id
        WHERE h.id = $1`,
      [id],
    );
    if (!row) throw new NotFoundException('Hospital invoice not found');
    const lines = await this.dataSource
      .getRepository(HospitalInvoiceLine)
      .find({ where: { hospitalInvoiceId: id }, order: { bookingId: 'ASC' } });
    return { ...this.view(row), lines };
  }

  /** Hospitals with on-credit trips that are not on any hospital invoice yet, for the "draft invoice" form. */
  async candidates(): Promise<HospitalCandidateResponse[]> {
    const rows = await this.dataSource.query<
      {
        hospital_organization_id: string;
        name: string;
        trips: string;
        total: string;
        first_on: string;
        last_on: string;
      }[]
    >(
      `SELECT i.hospital_organization_id, o.name, count(*)::text AS trips, sum(i.total_paise)::text AS total,
              min((i.issued_at AT TIME ZONE $1)::date)::text AS first_on,
              max((i.issued_at AT TIME ZONE $1)::date)::text AS last_on
         FROM invoices i
         JOIN booking_financials f ON f.booking_id = i.booking_id
         JOIN organizations o ON o.id = i.hospital_organization_id
        WHERE i.payer_type = 'HOSPITAL' AND f.payment_status = 'ON_CREDIT'
          AND NOT EXISTS (SELECT 1 FROM hospital_invoice_lines l WHERE l.booking_id = i.booking_id)
        GROUP BY i.hospital_organization_id, o.name ORDER BY lower(o.name)`,
      [this.timeZone],
    );
    return rows.map((r) => ({
      hospitalOrganizationId: r.hospital_organization_id,
      hospitalName: r.name,
      tripCount: Number(r.trips),
      totalPaise: Number(r.total),
      firstInvoicedOn: r.first_on,
      lastInvoicedOn: r.last_on,
    }));
  }

  /** Drafts an invoice from the hospital's ON_CREDIT trips invoiced inside the period. */
  async createDraft(
    input: { hospitalOrganizationId: string; periodStart: string; periodEnd: string },
    actorUserId: string,
  ) {
    const problem = periodProblem(
      { start: input.periodStart, end: input.periodEnd },
      todayIn(this.timeZone),
    );
    if (problem) throw new BadRequestException(problem);
    try {
      const id = await this.dataSource.transaction(async (tx) => {
        const [hospital] = await tx.query<{ type: string }[]>(
          'SELECT type FROM organizations WHERE id = $1 FOR UPDATE',
          [input.hospitalOrganizationId],
        );
        if (hospital?.type !== 'HOSPITAL') throw new NotFoundException('Hospital not found');

        const existing = await tx.query<{ period_start: string; period_end: string }[]>(
          `SELECT period_start::text, period_end::text FROM hospital_invoices
            WHERE hospital_organization_id = $1`,
          [input.hospitalOrganizationId],
        );
        const wanted = { start: input.periodStart, end: input.periodEnd };
        if (
          existing.some((e) => periodsOverlap(wanted, { start: e.period_start, end: e.period_end }))
        ) {
          throw new ConflictException(
            'This hospital already has an invoice that overlaps this period',
          );
        }

        const trips = await tx.query<{ booking_id: string; invoice_id: string; total: string }[]>(
          `SELECT i.booking_id, i.id AS invoice_id, i.total_paise::text AS total
             FROM invoices i JOIN booking_financials f ON f.booking_id = i.booking_id
            WHERE i.hospital_organization_id = $1 AND i.payer_type = 'HOSPITAL'
              AND f.payment_status = 'ON_CREDIT'
              AND (i.issued_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date
              AND NOT EXISTS (SELECT 1 FROM hospital_invoice_lines l WHERE l.booking_id = i.booking_id)
            ORDER BY i.issued_at`,
          [input.hospitalOrganizationId, input.periodStart, input.periodEnd, this.timeZone],
        );
        if (trips.length === 0) {
          throw new ConflictException(
            'This hospital has no unbilled on-credit trips in that period',
          );
        }
        const total = trips.reduce((sum, t) => sum + Number(t.total), 0);
        const invoices = tx.getRepository(HospitalInvoice);
        const header = await invoices.save(
          invoices.create({
            hospitalOrganizationId: input.hospitalOrganizationId,
            periodStart: input.periodStart,
            periodEnd: input.periodEnd,
            status: 'DRAFT',
            totalPaise: total,
            createdByUserId: actorUserId,
          }),
        );
        await tx.getRepository(HospitalInvoiceLine).insert(
          trips.map((t) => ({
            hospitalInvoiceId: header.id,
            bookingId: t.booking_id,
            invoiceId: t.invoice_id,
            amountPaise: Number(t.total),
          })),
        );
        await this.audit.record(
          {
            action: 'hospital_invoice.drafted',
            entityType: 'hospital_invoice',
            entityId: header.id,
            organizationId: input.hospitalOrganizationId,
            actorUserId,
            metadata: {
              periodStart: input.periodStart,
              periodEnd: input.periodEnd,
              tripCount: trips.length,
              totalPaise: total,
            },
          },
          tx,
        );
        return header.id;
      });
      return this.get(id);
    } catch (error) {
      // Two drafts racing for the same trips: the second one loses on the unique booking line.
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'Another invoice has just taken some of these trips; try again',
        );
      }
      throw error;
    }
  }

  async issue(id: string, actorUserId: string, reason: string | null) {
    await this.dataSource.transaction(async (tx) => {
      const invoice = await this.lock(tx, id);
      if (invoice.status !== 'DRAFT') {
        throw new ConflictException(`Only a draft can be issued (this one is ${invoice.status}).`);
      }
      invoice.number = await nextDocumentNumber(
        tx,
        'HOSPITAL_INVOICE',
        fiscalYear(new Date(), this.timeZone),
      );
      invoice.status = 'ISSUED';
      invoice.issuedByUserId = actorUserId;
      invoice.issuedAt = new Date();
      await tx.getRepository(HospitalInvoice).save(invoice);
      await this.audit.record(
        {
          action: 'hospital_invoice.issued',
          entityType: 'hospital_invoice',
          entityId: id,
          organizationId: invoice.hospitalOrganizationId,
          actorUserId,
          reason,
          metadata: { invoiceNumber: invoice.number, totalPaise: invoice.totalPaise },
        },
        tx,
      );
    });
    return this.get(id);
  }

  /**
   * The hospital paid the whole invoice by bank transfer. Each booking gets its own payment (its bank
   * reference is the one given plus the line number, because a bank reference is unique per payment).
   */
  async recordPayment(
    id: string,
    input: { reference: string; amountPaise: number },
    actorUserId: string,
    reason: string | null,
  ) {
    try {
      await this.dataSource.transaction(async (tx) => {
        const invoice = await this.lock(tx, id);
        if (invoice.status !== 'ISSUED') {
          throw new ConflictException(
            `Only an issued invoice can be paid (this one is ${invoice.status}).`,
          );
        }
        if (input.amountPaise !== invoice.totalPaise) {
          throw new ConflictException(
            `The payment must equal the invoice total (${invoice.totalPaise} paise).`,
          );
        }
        const lines = await tx
          .getRepository(HospitalInvoiceLine)
          .find({ where: { hospitalInvoiceId: id }, order: { bookingId: 'ASC' } });
        for (const [index, line] of lines.entries()) {
          await this.payments.recordBankTransferIn(
            tx,
            line.bookingId,
            line.amountPaise,
            `${input.reference.trim()}/${index + 1}`,
            actorUserId,
          );
        }
        invoice.status = 'PAID';
        invoice.paidReference = input.reference.trim();
        invoice.paidByUserId = actorUserId;
        invoice.paidAt = new Date();
        await tx.getRepository(HospitalInvoice).save(invoice);
        await this.audit.record(
          {
            action: 'hospital_invoice.paid',
            entityType: 'hospital_invoice',
            entityId: id,
            organizationId: invoice.hospitalOrganizationId,
            actorUserId,
            reason,
            metadata: {
              invoiceNumber: invoice.number,
              totalPaise: invoice.totalPaise,
              tripCount: lines.length,
              bankReference: invoice.paidReference,
            },
          },
          tx,
        );
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('This bank reference is already recorded');
      }
      throw error;
    }
    return this.get(id);
  }

  private async lock(tx: EntityManager, id: string): Promise<HospitalInvoice> {
    const invoice = await tx
      .getRepository(HospitalInvoice)
      .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!invoice) throw new NotFoundException('Hospital invoice not found');
    return invoice;
  }

  private view(r: Record<string, unknown>): HospitalInvoiceView {
    const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);
    const day = (v: unknown): string =>
      v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
    return {
      id: r.id as string,
      number: (r.number as string | null) ?? null,
      hospitalOrganizationId: r.hospital_organization_id as string,
      hospitalName: r.hospital_name as string,
      periodStart: day(r.period_start),
      periodEnd: day(r.period_end),
      status: r.status as HospitalInvoice['status'],
      totalPaise: Number(r.total_paise),
      tripCount: Number(r.trip_count),
      paidReference: (r.paid_reference as string | null) ?? null,
      createdAt: iso(r.created_at) as string,
      issuedAt: iso(r.issued_at),
      paidAt: iso(r.paid_at),
    };
  }
}
