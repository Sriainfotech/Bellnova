import { Injectable } from '@nestjs/common';
import type { Namespace } from 'socket.io';

/** Room names. Membership is granted only by RealtimeGateway after authorisation. */
export const rooms = {
  user: (userId: string) => `user:${userId}`,
  booking: (bookingId: string) => `booking:${bookingId}`,
  driver: (membershipId: string) => `driver:${membershipId}`,
  dispatch: 'dispatch',
} as const;

/**
 * Emits real-time events. Safe to call before the gateway is initialised (and
 * in processes without a gateway): events are then simply not emitted; clients
 * catch up through the REST APIs (polling fallback, decision M5-D4).
 */
@Injectable()
export class RealtimeService {
  private namespace: Namespace | null = null;

  attach(namespace: Namespace): void {
    this.namespace = namespace;
  }

  toUser(userId: string, event: string, payload: unknown): void {
    this.namespace?.to(rooms.user(userId)).emit(event, payload);
  }

  toBooking(bookingId: string, event: string, payload: unknown): void {
    this.namespace?.to(rooms.booking(bookingId)).emit(event, payload);
  }

  toDriver(membershipId: string, event: string, payload: unknown): void {
    this.namespace?.to(rooms.driver(membershipId)).emit(event, payload);
  }

  toDispatch(event: string, payload: unknown): void {
    this.namespace?.to(rooms.dispatch).emit(event, payload);
  }
}
