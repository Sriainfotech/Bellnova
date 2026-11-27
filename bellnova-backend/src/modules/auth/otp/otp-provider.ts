import { Injectable, Logger } from '@nestjs/common';
import { randomInt } from 'node:crypto';

export const OTP_PROVIDER = Symbol('OTP_PROVIDER');

/**
 * Abstraction over the SMS/OTP delivery provider (OQ-004). A production
 * adapter (e.g. an Indian DLT-registered SMS gateway) implements this
 * interface; nothing else in the code base changes.
 */
export interface OtpProvider {
  readonly name: string;
  /** Produces the code for a new challenge. */
  generateCode(length: number): string;
  /** Delivers the code. Must never log the code or the full phone number. */
  deliver(phoneE164: string, code: string): Promise<void>;
}

/** Cryptographically random numeric code. Used by real providers. */
export function generateNumericCode(length: number): string {
  let code = '';
  for (let i = 0; i < length; i += 1) code += randomInt(0, 10).toString();
  return code;
}

/**
 * DEVELOPMENT / TEST ONLY. Accepts the fixed DEV_OTP_CODE and sends nothing.
 *
 * Configuration validation refuses OTP_PROVIDER=development in staging and
 * production, and the auth module additionally refuses to construct this
 * adapter there.
 */
@Injectable()
export class DevelopmentOtpProvider implements OtpProvider {
  readonly name = 'development';
  private readonly logger = new Logger('DevelopmentOtpProvider');

  constructor(private readonly fixedCode: string) {}

  generateCode(): string {
    return this.fixedCode;
  }

  deliver(): Promise<void> {
    this.logger.debug('Development OTP provider: delivery skipped (use DEV_OTP_CODE)');
    return Promise.resolve();
  }
}
