/**
 * Payment gateway port (decision P4-D6, D-18). A real adapter (Razorpay, PayU...)
 * implements this when the client chooses a gateway; nothing else changes.
 * Money values are integer paise. No card data ever passes through here.
 */
export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

/** The gateway refused or could not be reached. The caller answers 502 and changes nothing. */
export class GatewayError extends Error {}

export interface GatewayCapture {
  /** The reference the gateway sent in its authorised webhook. */
  providerReference: string;
  amountPaise: number;
}

export interface GatewayRefund extends GatewayCapture {
  reason: string;
}

export interface GatewayResult {
  gatewayReference: string;
}

export interface PaymentGatewayAdapter {
  readonly name: string;
  /** True for the development adapter. Responses and F-04 say so. */
  readonly isMock: boolean;
  capture(call: GatewayCapture): Promise<GatewayResult>;
  refund(call: GatewayRefund): Promise<GatewayResult>;
}

/** A reference that starts with this makes the development adapter fail, so tests can exercise a 502. */
export const MOCK_FAILURE_PREFIX = 'fail-';

/**
 * DEVELOPMENT ONLY: answers instantly with a deterministic reference and moves no money.
 * Refused in staging and production (config validation and the module factory).
 */
export class DevelopmentGatewayAdapter implements PaymentGatewayAdapter {
  readonly name = 'dev-gateway';
  readonly isMock = true;

  capture(call: GatewayCapture): Promise<GatewayResult> {
    if (call.providerReference.startsWith(MOCK_FAILURE_PREFIX)) {
      return Promise.reject(new GatewayError('The mock gateway declined this capture'));
    }
    return Promise.resolve({ gatewayReference: `mock-capture-${call.providerReference}` });
  }

  refund(call: GatewayRefund): Promise<GatewayResult> {
    if (call.providerReference.startsWith(MOCK_FAILURE_PREFIX)) {
      return Promise.reject(new GatewayError('The mock gateway declined this refund'));
    }
    return Promise.resolve({
      gatewayReference: `mock-refund-${call.providerReference}-${call.amountPaise}`,
    });
  }
}
