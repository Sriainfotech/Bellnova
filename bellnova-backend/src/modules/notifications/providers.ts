import { randomUUID } from 'node:crypto';

/**
 * Delivery provider interfaces (decision M5-D2). Real adapters — an Indian
 * DLT-registered SMS gateway and a push service such as Firebase — implement
 * these when chosen (OQ-004). Nothing else changes.
 */
export const SMS_PROVIDER = Symbol('SMS_PROVIDER');
export const PUSH_PROVIDER = Symbol('PUSH_PROVIDER');

export interface DeliveryResult {
  provider: string;
  providerMessageId: string;
}

export interface SmsProvider {
  readonly name: string;
  send(phoneE164: string, body: string): Promise<DeliveryResult>;
}

export interface PushProvider {
  readonly name: string;
  send(
    tokens: { platform: string; token: string }[],
    message: { title: string; body: string; data: Record<string, string> },
  ): Promise<DeliveryResult>;
}

/**
 * DEVELOPMENT ONLY: records the message as sent without contacting anyone.
 * The rendered message stays in the `notifications` table (the outbox), where
 * developers inspect it via GET /admin/notifications. Refused in staging/production.
 */
export class DevelopmentSmsProvider implements SmsProvider {
  readonly name = 'dev-outbox';
  send(): Promise<DeliveryResult> {
    return Promise.resolve({ provider: this.name, providerMessageId: `dev-${randomUUID()}` });
  }
}

export class DevelopmentPushProvider implements PushProvider {
  readonly name = 'dev-outbox';
  send(): Promise<DeliveryResult> {
    return Promise.resolve({ provider: this.name, providerMessageId: `dev-${randomUUID()}` });
  }
}
