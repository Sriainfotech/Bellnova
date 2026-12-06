import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import {
  GATEWAY_SETTLEMENT_FILE,
  SettlementFileError,
  type GatewaySettlementFileAdapter,
} from './adapters/gateway-settlement-file.adapter';
import type {
  ImportResultResponse,
  ReconExceptionPage,
  ReconExceptionResponse,
  ReconImportPage,
  ReconImportResponse,
  ResolveExceptionDto,
  ResolveResultResponse,
} from './dto/reconciliation.dto';
import { LedgerService } from './ledger.service';
import {
  actionNeedsBooking,
  actionNeedsLines,
  actionProblem,
  allowedActions,
  classifyRow,
  type ExceptionKind,
  type PaymentFacts,
  type ResolutionAction,
} from './reconciliation-rules';

interface ExceptionRow {
  id: string;
  import_id: string;
  import_file_name: string;
  kind: ExceptionKind;
  provider_reference: string;
  booking_id: string | null;
  booking_reference: string | null;
  file_amount_paise: string;
  payment_amount_paise: string | null;
  details: string;
  status: string;
  resolution_action: string | null;
  resolution_reason: string | null;
  resolution_adjustment_id: string | null;
  resolved_by: string | null;
  resolved_at: Date | null;
  created_at: Date;
}

const iso = (value: Date | null): string | null => (value ? new Date(value).toISOString() : null);

/**
 * Gateway reconciliation (E5.14 to E5.16, E5.19, D-22): import the gateway's settlement file once, match each
 * row to a captured payment, raise an exception for every row that does not match, and resolve each exception
 * with an action and a reason. Nothing here edits a ledger row; any money effect is a new ledger adjustment.
 */
@Injectable()
export class ReconciliationService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(GATEWAY_SETTLEMENT_FILE) private readonly fileAdapter: GatewaySettlementFileAdapter,
    private readonly audit: AuditService,
    private readonly ledger: LedgerService,
  ) {}

  async importFile(
    fileName: string,
    content: string,
    actorUserId: string,
  ): Promise<ImportResultResponse> {
    let rows;
    try {
      rows = this.fileAdapter.parse(content);
    } catch (error) {
      if (error instanceof SettlementFileError) throw new BadRequestException(error.message);
      throw error;
    }
    const sha256 = createHash('sha256').update(content).digest('hex');

    const importId = await this.dataSource.transaction(async (tx) => {
      // One import at a time, so two uploads of the same file cannot both pass the check.
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['recon:import']);
      const [existing] = await tx.query<{ file_name: string; imported_at: Date }[]>(
        `SELECT file_name, imported_at FROM recon_imports WHERE sha256 = $1`,
        [sha256],
      );
      if (existing) {
        throw new ConflictException(
          `This file was already imported as "${existing.file_name}" on ${new Date(existing.imported_at).toISOString().slice(0, 10)}.`,
        );
      }

      const payments = await tx.query<
        {
          id: string;
          booking_id: string;
          provider_reference: string;
          status: string;
          amount_paise: string;
        }[]
      >(
        `SELECT id, booking_id, provider_reference, status, amount_paise FROM payments
          WHERE provider_reference = ANY($1::text[])`,
        [rows.map((r) => r.providerReference)],
      );
      const byReference = new Map<string, PaymentFacts>();
      for (const p of payments) {
        if (!byReference.has(p.provider_reference)) {
          byReference.set(p.provider_reference, {
            id: p.id,
            bookingId: p.booking_id,
            status: p.status,
            amountPaise: Number(p.amount_paise),
          });
        }
      }
      const classified = rows.map((row) => ({
        row,
        result: classifyRow(row, byReference.get(row.providerReference) ?? null),
      }));
      const exceptionCount = classified.filter((c) => c.result.exception).length;

      const [created] = await tx.query<{ id: string }[]>(
        `INSERT INTO recon_imports (file_name, sha256, row_count, matched_count, exception_count, imported_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [fileName, sha256, rows.length, rows.length - exceptionCount, exceptionCount, actorUserId],
      );
      const id = created.id;
      for (const { row, result } of classified) {
        await tx.query(
          `INSERT INTO recon_rows (import_id, line_number, provider_reference, amount_paise, settled_on, matched_payment_id)
           VALUES ($1, $2, $3, $4, $5::date, $6)`,
          [
            id,
            row.line,
            row.providerReference,
            row.amountPaise,
            row.settledOn,
            result.matchedPaymentId,
          ],
        );
        const exception = result.exception;
        if (exception) {
          await tx.query(
            `INSERT INTO recon_exceptions
               (import_id, kind, provider_reference, booking_id, file_amount_paise, payment_amount_paise, details)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              id,
              exception.kind,
              row.providerReference,
              exception.bookingId,
              row.amountPaise,
              exception.paymentAmountPaise,
              exception.details,
            ],
          );
        }
      }
      await this.audit.record(
        {
          action: 'recon.imported',
          entityType: 'recon_import',
          entityId: id,
          actorUserId,
          metadata: {
            sha256Prefix: sha256.slice(0, 12),
            rowCount: rows.length,
            matchedCount: rows.length - exceptionCount,
            exceptionCount,
          },
        },
        tx,
      );
      return id;
    });

    const [imported] = (await this.imports(1, 1, importId)).items;
    const exceptions = await this.exceptionRows('WHERE e.import_id = $1', [importId], 500, 0);
    return { import: imported, exceptions: exceptions.map((e) => this.exceptionView(e)) };
  }

  async imports(page: number, pageSize: number, onlyId?: string): Promise<ReconImportPage> {
    const where = onlyId ? 'WHERE i.id = $1' : '';
    const params: unknown[] = onlyId ? [onlyId] : [];
    const [{ total }] = await this.dataSource.query<{ total: string }[]>(
      `SELECT count(*)::text AS total FROM recon_imports i ${where}`,
      params,
    );
    const rows = await this.dataSource.query<
      {
        id: string;
        file_name: string;
        row_count: number;
        matched_count: number;
        exception_count: number;
        open_exceptions: string;
        imported_by: string | null;
        imported_at: Date;
      }[]
    >(
      `SELECT i.id, i.file_name, i.row_count, i.matched_count, i.exception_count,
              (SELECT count(*) FROM recon_exceptions e WHERE e.import_id = i.id AND e.status = 'OPEN')::text AS open_exceptions,
              u.display_name AS imported_by, i.imported_at
         FROM recon_imports i LEFT JOIN users u ON u.id = i.imported_by_user_id
         ${where}
        ORDER BY i.imported_at DESC, i.id
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, (page - 1) * pageSize],
    );
    return {
      items: rows.map((r): ReconImportResponse => ({
        id: r.id,
        fileName: r.file_name,
        rowCount: r.row_count,
        matchedCount: r.matched_count,
        exceptionCount: r.exception_count,
        openExceptions: Number(r.open_exceptions),
        importedBy: r.imported_by,
        importedAt: new Date(r.imported_at).toISOString(),
      })),
      page,
      pageSize,
      total: Number(total),
    };
  }

  async exceptions(
    status: string | undefined,
    page: number,
    pageSize: number,
  ): Promise<ReconExceptionPage> {
    const where = status ? 'WHERE e.status = $1' : '';
    const params: unknown[] = status ? [status] : [];
    const [{ total }] = await this.dataSource.query<{ total: string }[]>(
      `SELECT count(*)::text AS total FROM recon_exceptions e ${where}`,
      params,
    );
    const [{ open }] = await this.dataSource.query<{ open: string }[]>(
      `SELECT count(*)::text AS open FROM recon_exceptions WHERE status = 'OPEN'`,
    );
    const rows = await this.exceptionRows(where, params, pageSize, (page - 1) * pageSize);
    return {
      items: rows.map((r) => this.exceptionView(r)),
      page,
      pageSize,
      total: Number(total),
      open: Number(open),
    };
  }

  /** Resolves one exception with an action and a reason. Money can only change through a new ledger adjustment. */
  async resolve(
    exceptionId: string,
    input: ResolveExceptionDto,
    actorUserId: string,
  ): Promise<ResolveResultResponse> {
    const action = input.action as ResolutionAction;
    const reason = input.reason.trim();
    if (reason === '') throw new BadRequestException('A reason is required');

    const outcome = await this.dataSource.transaction(async (tx) => {
      const [row] = await tx.query<
        {
          id: string;
          kind: ExceptionKind;
          status: string;
          booking_id: string | null;
          provider_reference: string;
        }[]
      >(
        `SELECT id, kind, status, booking_id, provider_reference FROM recon_exceptions
          WHERE id = $1 FOR UPDATE`,
        [exceptionId],
      );
      if (!row) throw new NotFoundException('Reconciliation exception not found');
      if (row.status !== 'OPEN') throw new ConflictException('This exception is already resolved');
      const problem = actionProblem(row.kind, action);
      if (problem) throw new ConflictException(problem);

      let bookingId = row.booking_id;
      let adjustmentId: string | null = null;
      let adjustmentOutcome: string | null = null;

      if (actionNeedsBooking(action)) {
        const reference = input.bookingReference?.trim();
        if (!reference)
          throw new BadRequestException('bookingReference is required to link a booking');
        const [booking] = await tx.query<{ id: string }[]>(
          `SELECT id FROM bookings WHERE reference = $1`,
          [reference],
        );
        if (!booking) throw new NotFoundException(`No booking has the reference ${reference}`);
        bookingId = booking.id;
      }
      if (actionNeedsLines(action)) {
        if (!input.lines || input.lines.length < 2) {
          throw new BadRequestException(
            'At least two balanced lines are required to adjust the ledger',
          );
        }
        if (!bookingId)
          throw new ConflictException('This exception has no booking to adjust against');
        // A new ledger adjustment: balanced, with a reason, and a second approver when maker-checker is on.
        const created = await this.ledger.create(
          {
            bookingId,
            reason: `Reconciliation ${row.provider_reference}: ${reason}`.slice(0, 500),
            lines: input.lines,
          },
          actorUserId,
          tx,
        );
        adjustmentId = created.id;
        adjustmentOutcome = created.outcome;
      }

      await tx.query(
        `UPDATE recon_exceptions
            SET status = 'RESOLVED', resolution_action = $2, resolution_reason = $3,
                resolution_adjustment_id = $4, booking_id = $5, resolved_by_user_id = $6, resolved_at = now()
          WHERE id = $1`,
        [exceptionId, action, reason, adjustmentId, bookingId, actorUserId],
      );
      await this.audit.record(
        {
          action: 'recon.exception_resolved',
          entityType: 'recon_exception',
          entityId: exceptionId,
          actorUserId,
          reason,
          metadata: {
            kind: row.kind,
            resolution: action,
            bookingId,
            adjustmentId,
            adjustmentOutcome,
          },
        },
        tx,
      );
      return adjustmentOutcome;
    });

    const [view] = await this.exceptionRows('WHERE e.id = $1', [exceptionId], 1, 0);
    return { exception: this.exceptionView(view), adjustmentOutcome: outcome };
  }

  // --- helpers ------------------------------------------------------------------------------

  private exceptionRows(
    where: string,
    params: unknown[],
    limit: number,
    offset: number,
    db: DataSource | EntityManager = this.dataSource,
  ): Promise<ExceptionRow[]> {
    return db.query<ExceptionRow[]>(
      `SELECT e.id, e.import_id, i.file_name AS import_file_name, e.kind, e.provider_reference,
              e.booking_id, b.reference AS booking_reference, e.file_amount_paise,
              e.payment_amount_paise, e.details, e.status, e.resolution_action, e.resolution_reason,
              e.resolution_adjustment_id, u.display_name AS resolved_by, e.resolved_at, e.created_at
         FROM recon_exceptions e
         JOIN recon_imports i ON i.id = e.import_id
         LEFT JOIN bookings b ON b.id = e.booking_id
         LEFT JOIN users u ON u.id = e.resolved_by_user_id
         ${where}
        ORDER BY (e.status = 'OPEN') DESC, e.created_at DESC, e.id
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    );
  }

  private exceptionView(r: ExceptionRow): ReconExceptionResponse {
    return {
      id: r.id,
      importId: r.import_id,
      importFileName: r.import_file_name,
      kind: r.kind,
      providerReference: r.provider_reference,
      bookingId: r.booking_id,
      bookingReference: r.booking_reference,
      fileAmountPaise: Number(r.file_amount_paise),
      paymentAmountPaise: r.payment_amount_paise === null ? null : Number(r.payment_amount_paise),
      details: r.details,
      status: r.status,
      allowedActions: [...allowedActions(r.kind)],
      resolutionAction: r.resolution_action,
      resolutionReason: r.resolution_reason,
      resolutionAdjustmentId: r.resolution_adjustment_id,
      resolvedBy: r.resolved_by,
      resolvedAt: iso(r.resolved_at),
      createdAt: new Date(r.created_at).toISOString(),
    };
  }
}
