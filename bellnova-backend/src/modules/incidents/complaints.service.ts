import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { AuditService } from '../audit/audit.service';
import type { Booking } from '../dispatch/dispatch.entities';
import { canTransitionComplaint, type ComplaintStatus, generateReference } from './incident-rules';
import { Complaint, type ComplaintCategory, TripFeedback } from './incidents.entities';

const MAX_COMPLAINTS_PER_BOOKING = 5;

/** A person who is entitled to talk about one booking (the requester or the hospital). */
export interface Complainant {
  userId: string;
  hospitalOrganizationId: string | null;
}

/**
 * Complaints and post-trip feedback (DRD §3.4, FTS §3.1, §18).
 * Callers must already have verified access to `booking` (own patient booking
 * or own hospital booking); staff access goes through the staff methods.
 */
@Injectable()
export class ComplaintsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly audit: AuditService,
  ) {}

  // --- Complainant side -----------------------------------------------------------

  async create(
    booking: Booking,
    who: Complainant,
    input: { category: ComplaintCategory; description: string },
  ): Promise<Complaint> {
    return this.dataSource.transaction(async (tx) => {
      // Lock the booking row so concurrent complaints cannot exceed the limit.
      await tx.query('SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE', [booking.id]);
      const repo = tx.getRepository(Complaint);
      if ((await repo.count({ where: { bookingId: booking.id } })) >= MAX_COMPLAINTS_PER_BOOKING) {
        throw new ConflictException(
          `At most ${MAX_COMPLAINTS_PER_BOOKING} complaints can be filed per booking`,
        );
      }
      let reference = generateReference('CP');
      while (await repo.exists({ where: { reference } })) reference = generateReference('CP');

      const complaint = await repo.save(
        repo.create({
          reference,
          bookingId: booking.id,
          submittedByUserId: who.userId,
          hospitalOrganizationId: who.hospitalOrganizationId,
          category: input.category,
          description: input.description.trim(),
          status: 'OPEN',
        }),
      );
      await this.audit.record(
        {
          action: 'complaint.created',
          entityType: 'complaint',
          entityId: complaint.id,
          organizationId: who.hospitalOrganizationId,
          actorUserId: who.userId,
          // Never the description: complaints are written by patients.
          metadata: { reference, bookingReference: booking.reference, category: input.category },
        },
        tx,
      );
      return complaint;
    });
  }

  /** What the complainant may see about their own complaints (including the resolution). */
  async forBooking(bookingId: string) {
    const rows = await this.dataSource
      .getRepository(Complaint)
      .find({ where: { bookingId }, order: { createdAt: 'DESC' } });
    return rows.map((c) => this.ownerView(c));
  }

  private ownerView(c: Complaint) {
    return {
      id: c.id,
      reference: c.reference,
      bookingId: c.bookingId,
      category: c.category,
      description: c.description,
      status: c.status,
      resolutionNote: c.status === 'RESOLVED' || c.status === 'CLOSED' ? c.resolutionNote : null,
      createdAt: c.createdAt.toISOString(),
      resolvedAt: c.resolvedAt?.toISOString() ?? null,
    };
  }

  // --- Feedback ------------------------------------------------------------------------

  async submitFeedback(
    booking: Booking,
    userId: string,
    rating: number,
    comment: string | undefined,
  ): Promise<TripFeedback> {
    if (booking.status !== 'COMPLETED') {
      throw new ConflictException('Feedback can be given only for a completed trip');
    }
    const threshold = this.config.get('FEEDBACK_LOW_RATING_THRESHOLD', { infer: true });
    return this.dataSource.transaction(async (tx) => {
      const repo = tx.getRepository(TripFeedback);
      if (await repo.exists({ where: { bookingId: booking.id } })) {
        throw new ConflictException('Feedback has already been given for this booking');
      }
      const feedback = await repo.save(
        repo.create({
          bookingId: booking.id,
          submittedByUserId: userId,
          rating,
          comment: comment?.trim() || null,
        }),
      );
      await this.audit.record(
        {
          action: rating <= threshold ? 'feedback.low_rating' : 'feedback.submitted',
          entityType: 'booking',
          entityId: booking.id,
          organizationId: booking.hospitalOrganizationId,
          actorUserId: userId,
          metadata: { bookingReference: booking.reference, rating },
        },
        tx,
      );
      return feedback;
    });
  }

  async feedbackFor(bookingId: string) {
    const f = await this.dataSource.getRepository(TripFeedback).findOne({ where: { bookingId } });
    return f
      ? { rating: f.rating, comment: f.comment, createdAt: f.createdAt.toISOString() }
      : null;
  }

  // --- Staff side -------------------------------------------------------------------------

  async list(filter: { status?: ComplaintStatus; assignedToUserId?: string }, limit: number) {
    const rows = await this.dataSource.getRepository(Complaint).find({
      where: {
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.assignedToUserId ? { assignedToUserId: filter.assignedToUserId } : {}),
      },
      order: { createdAt: 'ASC' },
      take: limit,
    });
    const refs = await this.dataSource.query<{ id: string; reference: string }[]>(
      'SELECT id, reference FROM bookings WHERE id = ANY($1::uuid[])',
      [rows.map((r) => r.bookingId)],
    );
    return rows.map((c) => ({
      id: c.id,
      reference: c.reference,
      bookingId: c.bookingId,
      bookingReference: refs.find((r) => r.id === c.bookingId)?.reference ?? null,
      category: c.category,
      status: c.status,
      assignedToUserId: c.assignedToUserId,
      createdAt: c.createdAt.toISOString(),
    }));
  }

  /** Staff detail. Every view is audited because the text is written by patients. */
  async detail(id: string, actorUserId: string) {
    const c = await this.dataSource.getRepository(Complaint).findOne({ where: { id } });
    if (!c) throw new NotFoundException('Complaint not found');
    const [booking] = await this.dataSource.query<{ reference: string; status: string }[]>(
      'SELECT reference, status FROM bookings WHERE id = $1',
      [c.bookingId],
    );
    const [financials] = await this.dataSource.query<{ payment_status: string }[]>(
      'SELECT payment_status FROM booking_financials WHERE booking_id = $1',
      [c.bookingId],
    );
    await this.audit.record({
      action: 'complaint.viewed',
      entityType: 'complaint',
      entityId: id,
      organizationId: c.hospitalOrganizationId,
      actorUserId,
      metadata: { reference: c.reference },
    });
    return {
      ...this.ownerView(c),
      booking: {
        reference: booking?.reference ?? null,
        status: booking?.status ?? null,
        paymentStatus: financials?.payment_status ?? null,
      },
      assignedToUserId: c.assignedToUserId,
    };
  }

  async claim(id: string, actorUserId: string) {
    return this.move(id, actorUserId, 'IN_REVIEW', null, 'complaint.claimed', (c) => {
      c.assignedToUserId = actorUserId;
    });
  }

  async resolve(id: string, actorUserId: string, note: string) {
    if (!note?.trim()) throw new BadRequestException('A resolution note is required');
    return this.move(id, actorUserId, 'RESOLVED', note.trim(), 'complaint.resolved', (c) => {
      c.resolutionNote = note.trim();
      c.resolvedAt = new Date();
      c.assignedToUserId ??= actorUserId;
    });
  }

  async close(id: string, actorUserId: string) {
    return this.move(id, actorUserId, 'CLOSED', null, 'complaint.closed', () => undefined);
  }

  private async move(
    id: string,
    actorUserId: string,
    to: ComplaintStatus,
    reason: string | null,
    action: string,
    apply: (c: Complaint) => void,
  ) {
    return this.dataSource.transaction(async (tx) => {
      const c = await tx
        .getRepository(Complaint)
        .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!c) throw new NotFoundException('Complaint not found');
      if (!canTransitionComplaint(c.status, to)) {
        throw new ConflictException(`Cannot move a complaint from ${c.status} to ${to}`);
      }
      const previous = c.status;
      c.status = to;
      apply(c);
      await tx.getRepository(Complaint).save(c);
      await this.audit.record(
        {
          action,
          entityType: 'complaint',
          entityId: id,
          organizationId: c.hospitalOrganizationId,
          actorUserId,
          reason,
          metadata: { reference: c.reference, previousStatus: previous, status: to },
        },
        tx,
      );
      return this.ownerView(c);
    });
  }
}
