import { Global, Injectable, Logger, Module } from '@nestjs/common';

/**
 * Domain events published AFTER the originating transaction has committed.
 * They let one module react to another without a circular dependency
 * (e.g. billing reacts to trip completion in dispatch).
 *
 * Delivery is in-process and best-effort: a failing handler is logged and does
 * not affect the publisher. Handlers must be safe to re-run (finance can
 * re-trigger work from the review queue). A durable queue replaces this when
 * the job-queue technology is chosen (DRD §8).
 */
export type DomainEvent =
  | { type: 'booking.created'; bookingId: string }
  | { type: 'booking.completed'; bookingId: string }
  | { type: 'booking.closed_without_trip'; bookingId: string }
  | {
      type: 'incident.alert';
      incidentId: string;
      reference: string;
      severity: string;
      category: string;
      level: number;
      kind: 'reported' | 'escalated' | 'severity_raised';
    }
  | {
      /** Contract C-1: published after commit, once per eligibility change. Never describes availability. */
      type: 'vehicle.eligibility_changed';
      vehicleId: string;
      organizationId: string;
      from: string;
      to: string;
      reasons: {
        code: string;
        subject: string;
        documentTypeCode?: string;
        equipmentItemId?: string;
      }[];
      at: string;
    }
  | {
      type: 'vehicle.location';
      vehicleId: string;
      organizationId: string;
      availability: string;
      /** Set only while the vehicle serves a booking with active tracking. */
      bookingId: string | null;
      lat: number;
      lng: number;
      at: string;
    };

type Handler<E extends DomainEvent> = (event: E) => Promise<void>;

@Injectable()
export class DomainEvents {
  private readonly logger = new Logger(DomainEvents.name);
  private readonly handlers = new Map<DomainEvent['type'], Handler<DomainEvent>[]>();

  subscribe<T extends DomainEvent['type']>(
    type: T,
    handler: Handler<Extract<DomainEvent, { type: T }>>,
  ): void {
    const list = this.handlers.get(type) ?? [];
    list.push(handler as Handler<DomainEvent>);
    this.handlers.set(type, list);
  }

  async publish(event: DomainEvent): Promise<void> {
    for (const handler of this.handlers.get(event.type) ?? []) {
      try {
        await handler(event);
      } catch (error) {
        this.logger.error(
          `Handler for ${event.type} failed: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
      }
    }
  }
}

@Global()
@Module({ providers: [DomainEvents], exports: [DomainEvents] })
export class DomainEventsModule {}
