import { Logger, OnModuleDestroy } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Namespace, Socket } from 'socket.io';
import { DataSource } from 'typeorm';
import { DomainEvents } from '../../common/events/domain-events';
import { AccessControlService } from '../access-control/access-control.service';
import { SessionsService } from '../auth/sessions.service';
import { TokenService } from '../auth/token.service';
import { UsersService } from '../users/users.service';
import { RealtimeService, rooms } from './realtime.service';

interface SocketPrincipal {
  userId: string;
  sessionId: string;
}

type Ack = { ok: true; room: string } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_RECHECK_MS = 60_000;
const TRACKING = ['ACCEPTED', 'EN_ROUTE', 'ARRIVED', 'ON_TRIP', 'AT_DESTINATION'];

/**
 * Real-time gateway (decision M5-D4), namespace `/realtime`.
 *
 * - Connection: `auth.token` = access token; same checks as REST (valid JWT,
 *   active session, active user). Sessions are re-checked every minute.
 * - Every subscription is authorised on the server; clients never choose rooms
 *   directly. See MILESTONE_5_PLAN §3.
 */
@WebSocketGateway({ namespace: '/realtime' })
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeGateway.name);
  private namespace: Namespace | null = null;
  private recheckTimer: NodeJS.Timeout | undefined;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly realtime: RealtimeService,
    private readonly tokens: TokenService,
    private readonly sessions: SessionsService,
    private readonly users: UsersService,
    private readonly accessControl: AccessControlService,
    private readonly events: DomainEvents,
  ) {}

  afterInit(namespace: Namespace): void {
    this.namespace = namespace;
    this.realtime.attach(namespace);
    this.events.subscribe('vehicle.location', (e) => {
      this.realtime.toDispatch('vehicle.position', {
        vehicleId: e.vehicleId,
        organizationId: e.organizationId,
        availability: e.availability,
        lat: e.lat,
        lng: e.lng,
        at: e.at,
      });
      if (e.bookingId) {
        this.realtime.toBooking(e.bookingId, 'vehicle.location', {
          bookingId: e.bookingId,
          lat: e.lat,
          lng: e.lng,
          lastUpdatedAt: e.at,
        });
      }
      return Promise.resolve();
    });
    this.events.subscribe('incident.alert', (e) => {
      this.realtime.toDispatch('incident.alert', {
        incidentId: e.incidentId,
        reference: e.reference,
        severity: e.severity,
        category: e.category,
        level: e.level,
        kind: e.kind,
      });
      return Promise.resolve();
    });
    this.recheckTimer = setInterval(() => void this.recheckSessions(), SESSION_RECHECK_MS);
    this.recheckTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.recheckTimer) clearInterval(this.recheckTimer);
  }

  async handleConnection(client: Socket): Promise<void> {
    const token = (client.handshake.auth as { token?: unknown } | undefined)?.token;
    const principal = typeof token === 'string' ? await this.tokens.verifyAccessToken(token) : null;
    const valid =
      principal !== null &&
      (await this.sessions.isActive(principal.sessionId, principal.userId)) &&
      (await this.users.findById(principal.userId))?.status === 'ACTIVE';
    if (!valid || !principal) {
      client.emit('error', { message: 'Authentication required' });
      client.disconnect(true);
      return;
    }
    (client.data as { principal?: SocketPrincipal }).principal = principal;
    await client.join(rooms.user(principal.userId));
    client.emit('ready', { userId: principal.userId });
  }

  @SubscribeMessage('subscribe')
  async subscribe(@ConnectedSocket() client: Socket, @MessageBody() body: unknown): Promise<Ack> {
    const principal = (client.data as { principal?: SocketPrincipal }).principal;
    if (!principal || !(await this.sessions.isActive(principal.sessionId, principal.userId))) {
      client.disconnect(true);
      return { ok: false, error: 'Authentication required' };
    }
    const request = (body ?? {}) as {
      channel?: unknown;
      bookingId?: unknown;
      organizationId?: unknown;
    };
    try {
      let room: string | null = null;
      if (
        request.channel === 'booking' &&
        typeof request.bookingId === 'string' &&
        UUID.test(request.bookingId)
      ) {
        room = (await this.canSeeBooking(principal.userId, request.bookingId))
          ? rooms.booking(request.bookingId)
          : null;
      } else if (
        request.channel === 'driver' &&
        typeof request.organizationId === 'string' &&
        UUID.test(request.organizationId)
      ) {
        const membershipId = await this.driverMembership(principal.userId, request.organizationId);
        room = membershipId ? rooms.driver(membershipId) : null;
      } else if (request.channel === 'dispatch') {
        const platform = await this.accessControl.getPlatformPermissions(principal.userId);
        room = platform.has('platform.dispatch.read') ? rooms.dispatch : null;
      } else {
        return { ok: false, error: 'Unknown subscription' };
      }
      if (!room) return { ok: false, error: 'Forbidden' };
      await client.join(room);
      return { ok: true, room };
    } catch (error) {
      this.logger.warn(
        `Subscription failed: ${error instanceof Error ? error.message : 'unknown'}`,
      );
      return { ok: false, error: 'Subscription failed' };
    }
  }

  @SubscribeMessage('unsubscribe')
  async unsubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ): Promise<{ ok: true }> {
    const room = (body as { room?: unknown } | null)?.room;
    if (typeof room === 'string' && !room.startsWith('user:')) await client.leave(room);
    return { ok: true };
  }

  /** Requester, hospital member with bookings.read, assigned driver, or dispatcher. */
  private async canSeeBooking(userId: string, bookingId: string): Promise<boolean> {
    const [b] = await this.dataSource.query<
      {
        channel: string;
        requested_by_user_id: string;
        hospital_organization_id: string | null;
        status: string;
        driver_user_id: string | null;
      }[]
    >(
      `SELECT b.channel, b.requested_by_user_id, b.hospital_organization_id, b.status,
              m.user_id AS driver_user_id
         FROM bookings b
         LEFT JOIN organization_memberships m ON m.id = b.assigned_driver_membership_id AND m.status = 'ACTIVE'
        WHERE b.id = $1`,
      [bookingId],
    );
    if (!b) return false;
    if (b.channel === 'PATIENT' && b.requested_by_user_id === userId) return true;
    if (b.driver_user_id === userId && TRACKING.includes(b.status)) return true;
    if (b.hospital_organization_id) {
      const perms = await this.accessControl.getOrganizationPermissions(
        userId,
        b.hospital_organization_id,
      );
      if (perms.has('bookings.read')) return true;
    }
    const platform = await this.accessControl.getPlatformPermissions(userId);
    return platform.has('platform.dispatch.read');
  }

  private async driverMembership(userId: string, organizationId: string): Promise<string | null> {
    const [row] = await this.dataSource.query<{ id: string }[]>(
      `SELECT m.id FROM organization_memberships m
         JOIN membership_roles mr ON mr.membership_id = m.id
         JOIN roles r ON r.id = mr.role_id AND r.code = 'DRIVER_EMT'
        WHERE m.organization_id = $1 AND m.user_id = $2 AND m.status = 'ACTIVE'`,
      [organizationId, userId],
    );
    return row?.id ?? null;
  }

  /** Disconnects sockets whose session was revoked or expired. */
  private async recheckSessions(): Promise<void> {
    if (!this.namespace) return;
    for (const socket of this.namespace.sockets.values()) {
      const principal = (socket.data as { principal?: SocketPrincipal }).principal;
      if (!principal || !(await this.sessions.isActive(principal.sessionId, principal.userId))) {
        socket.disconnect(true);
      }
    }
  }
}
