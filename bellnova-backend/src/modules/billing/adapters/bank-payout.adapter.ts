/**
 * Bank payout port (P5-D7, D-21). A real adapter (a bank's bulk-payment file or API) implements this when
 * the client chooses one; nothing else changes. Money values are integer paise. Partner bank details are not
 * held here (M2-D4): a real adapter will look them up by organisation id when they exist.
 */
export const BANK_PAYOUT = Symbol('BANK_PAYOUT');

/** The bank or the adapter refused or could not be reached. The caller answers 502 and changes nothing. */
export class PayoutError extends Error {}

export interface PayoutLine {
  /** The settlement batch being paid. */
  batchId: string;
  organizationId: string;
  amountPaise: number;
}

export interface PayoutRequest {
  cycleId: string;
  payoutDate: string;
  lines: readonly PayoutLine[];
}

export interface PayoutResult {
  /** The reference of the whole payout file. */
  fileReference: string;
  /** One reference per line, in the same order as the request. */
  lineReferences: readonly string[];
}

export interface BankPayoutAdapter {
  readonly name: string;
  /** True for the development adapter. Responses and F-07 say so. */
  readonly isMock: boolean;
  pay(request: PayoutRequest): Promise<PayoutResult>;
}

/** A cycle id that starts with this makes the development adapter fail, so tests can exercise a 502. */
export const MOCK_PAYOUT_FAILURE_PREFIX = 'fail-';

/**
 * DEVELOPMENT ONLY: answers instantly with deterministic references and moves no money.
 * Refused in staging and production (config validation and the module factory).
 */
export class DevelopmentBankPayoutAdapter implements BankPayoutAdapter {
  readonly name = 'dev-bank';
  readonly isMock = true;

  pay(request: PayoutRequest): Promise<PayoutResult> {
    if (request.cycleId.startsWith(MOCK_PAYOUT_FAILURE_PREFIX)) {
      return Promise.reject(new PayoutError('The mock bank declined this payout file'));
    }
    const fileReference = `MOCKBANK-${request.cycleId.slice(0, 8).toUpperCase()}`;
    return Promise.resolve({
      fileReference,
      lineReferences: request.lines.map((_, index) => `${fileReference}-${index + 1}`),
    });
  }
}
