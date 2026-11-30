import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { type BookingStatus, canTransition } from './booking-rules';
import { Booking, BookingStatusHistory } from './dispatch.entities';

export interface TransitionOptions {
  actorUserId: string | null;
  reason?: string | null;
  metadata?: Record<string, unknown>;
  /** Extra booking columns to set in the same update (e.g. assignment). */
  changes?: Partial<Booking>;
}

/**
 * The only way a booking changes status. Every change is validated against the
 * transition table (booking-rules.ts) and recorded in the append-only status
 * history in the same transaction.
 */
@Injectable()
export class BookingStateService {
  /** Loads the booking with a row lock. Must be called inside a transaction. */
  async lock(tx: EntityManager, bookingId: string): Promise<Booking> {
    const booking = await tx
      .getRepository(Booking)
      .findOne({ where: { id: bookingId }, lock: { mode: 'pessimistic_write' } });
    if (!booking) throw new NotFoundException('Booking not found');
    return booking;
  }

  async transition(
    tx: EntityManager,
    booking: Booking,
    to: BookingStatus,
    options: TransitionOptions,
  ): Promise<Booking> {
    const from = booking.status;
    if (!canTransition(from, to)) {
      throw new ConflictException(`Booking cannot move from ${from} to ${to}`);
    }
    Object.assign(booking, options.changes ?? {}, {
      status: to,
      statusReason: options.reason ?? null,
    });
    await tx.getRepository(Booking).update(
      { id: booking.id },
      {
        ...(options.changes ?? {}),
        status: to,
        statusReason: options.reason ?? null,
      },
    );
    await this.record(tx, booking.id, from, to, options);
    return booking;
  }

  /** History entry for the initial status (no `from`). */
  async recordInitial(tx: EntityManager, bookingId: string, actorUserId: string): Promise<void> {
    await this.record(tx, bookingId, null, 'CREATED', { actorUserId });
  }

  private async record(
    tx: EntityManager,
    bookingId: string,
    from: BookingStatus | null,
    to: BookingStatus,
    options: TransitionOptions,
  ): Promise<void> {
    const repo = tx.getRepository(BookingStatusHistory);
    await repo.save(
      repo.create({
        bookingId,
        fromStatus: from,
        toStatus: to,
        actorUserId: options.actorUserId,
        reason: options.reason ?? null,
        metadata: options.metadata ?? {},
        occurredAt: new Date(),
      }),
    );
  }
}
