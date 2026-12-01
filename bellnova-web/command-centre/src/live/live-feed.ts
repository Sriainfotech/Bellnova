import { io, type Socket } from 'socket.io-client';
import type { components } from '@/api/schema';
import type { Connection } from './freshness';

type Schemas = components['schemas'];

/** Event payloads come from the OpenAPI contract (documented as schemas), never hand-written. */
export type FeedEvent =
  | { name: 'booking.status'; payload: Schemas['BookingStatusEvent'] }
  | { name: 'vehicle.position'; payload: Schemas['VehiclePositionEvent'] }
  | { name: 'incident.alert'; payload: Schemas['IncidentAlertEvent'] };

const EVENT_NAMES = ['booking.status', 'vehicle.position', 'incident.alert'] as const;

export type SocketLike = Pick<Socket, 'on' | 'emit' | 'disconnect'>;
export type IoFactory = (url: string, options: Record<string, unknown>) => SocketLike;

type Ack = { ok: true; room: string } | { ok: false; error: string };

export type LiveFeed = ReturnType<typeof createLiveFeed>;

/**
 * One real-time connection to the backend (Socket.IO namespace /realtime, room "dispatch"; see
 * docs/milestones/MILESTONE_5_PLAN.md). The backend authorises the subscription; this class only
 * reports whether it is connected and passes events on.
 *
 * The connection is WebSocket-only: either it is up or it is down, which keeps "is the data live?"
 * honest (no silent downgrade to long polling that would hide latency).
 */
export function createLiveFeed(options: {
  url: string;
  getToken: () => Promise<string | null>;
  ioFactory?: IoFactory;
}) {
  const factory: IoFactory =
    options.ioFactory ?? ((url, opts) => io(url, opts as Parameters<typeof io>[1]));
  let connection: Connection = 'connecting';
  let socket: SocketLike | null = null;
  const connectionListeners = new Set<(c: Connection) => void>();
  const eventListeners = new Set<(event: FeedEvent) => void>();

  function setConnection(next: Connection) {
    if (next === connection) return;
    connection = next;
    connectionListeners.forEach((l) => l(next));
  }

  function start() {
    if (socket) return;
    socket = factory(options.url, {
      transports: ['websocket'],
      reconnection: true,
      reconnectionDelay: 500,
      reconnectionDelayMax: 5_000,
      // A function, so every (re)connection presents a currently valid access token.
      auth: (callback: (data: { token: string | null }) => void) => {
        void options.getToken().then((token) => callback({ token }));
      },
    });
    // The backend authenticates a connection a moment AFTER it opens and then sends 'ready'. Subscribing
    // earlier is refused (and drops the connection), so wait for 'ready'.
    socket.on('ready', () => {
      socket?.emit('subscribe', { channel: 'dispatch' }, (ack: Ack) => {
        setConnection(ack.ok ? 'live' : 'unavailable');
      });
    });
    socket.on('disconnect', () => setConnection('disconnected'));
    socket.on('connect_error', () => setConnection('disconnected'));
    for (const name of EVENT_NAMES) {
      socket.on(name, (payload: unknown) => {
        const event = { name, payload } as FeedEvent;
        eventListeners.forEach((l) => l(event));
      });
    }
  }

  function stop() {
    socket?.disconnect();
    socket = null;
    setConnection('connecting');
  }

  return {
    start,
    stop,
    getConnection: () => connection,
    onConnection(listener: (c: Connection) => void) {
      connectionListeners.add(listener);
      return () => void connectionListeners.delete(listener);
    },
    onEvent(listener: (event: FeedEvent) => void) {
      eventListeners.add(listener);
      return () => void eventListeners.delete(listener);
    },
  };
}
