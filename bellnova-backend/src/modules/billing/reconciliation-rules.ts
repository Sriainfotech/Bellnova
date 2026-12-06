/**
 * Gateway reconciliation rules (D-22, P5-D10): how a row of the gateway's settlement file is matched to a
 * payment, which exception it raises when it does not match, and which resolutions are allowed for it.
 * Pure functions; the service does the reading and writing.
 */

export type ExceptionKind = 'UNKNOWN_REFERENCE' | 'AMOUNT_MISMATCH' | 'NOT_CAPTURED';

export interface FileRowFacts {
  providerReference: string;
  amountPaise: number;
}

export interface PaymentFacts {
  id: string;
  bookingId: string;
  status: string;
  amountPaise: number;
}

export interface Classified {
  /** The payment the row matched, or null when it raised an exception. */
  matchedPaymentId: string | null;
  exception: {
    kind: ExceptionKind;
    bookingId: string | null;
    paymentAmountPaise: number | null;
    details: string;
  } | null;
}

const rupees = (paise: number): string => `₹${(paise / 100).toFixed(2)}`;

/** A row matches a SUCCEEDED payment with the same reference and the same amount. Anything else is an exception. */
export function classifyRow(row: FileRowFacts, payment: PaymentFacts | null): Classified {
  if (!payment) {
    return {
      matchedPaymentId: null,
      exception: {
        kind: 'UNKNOWN_REFERENCE',
        bookingId: null,
        paymentAmountPaise: null,
        details: 'The gateway reports a payment this system has no record of.',
      },
    };
  }
  if (payment.status !== 'SUCCEEDED') {
    return {
      matchedPaymentId: null,
      exception: {
        kind: 'NOT_CAPTURED',
        bookingId: payment.bookingId,
        paymentAmountPaise: payment.amountPaise,
        details: `The gateway settled this payment but it is ${payment.status} here, not captured.`,
      },
    };
  }
  if (payment.amountPaise !== row.amountPaise) {
    return {
      matchedPaymentId: null,
      exception: {
        kind: 'AMOUNT_MISMATCH',
        bookingId: payment.bookingId,
        paymentAmountPaise: payment.amountPaise,
        details: `The gateway settled ${rupees(row.amountPaise)}; this system captured ${rupees(payment.amountPaise)}.`,
      },
    };
  }
  return { matchedPaymentId: payment.id, exception: null };
}

export type ResolutionAction =
  | 'ACKNOWLEDGE'
  | 'DISPUTE_WITH_GATEWAY'
  | 'ADJUST_LEDGER'
  | 'LINK_TO_BOOKING'
  | 'ESCALATE_TO_GATEWAY';

export const RESOLUTION_ACTIONS: readonly ResolutionAction[] = [
  'ACKNOWLEDGE',
  'DISPUTE_WITH_GATEWAY',
  'ADJUST_LEDGER',
  'LINK_TO_BOOKING',
  'ESCALATE_TO_GATEWAY',
];

const ALLOWED: Record<ExceptionKind, readonly ResolutionAction[]> = {
  UNKNOWN_REFERENCE: ['LINK_TO_BOOKING', 'ESCALATE_TO_GATEWAY', 'ACKNOWLEDGE'],
  AMOUNT_MISMATCH: ['DISPUTE_WITH_GATEWAY', 'ADJUST_LEDGER', 'ACKNOWLEDGE'],
  NOT_CAPTURED: ['DISPUTE_WITH_GATEWAY', 'ADJUST_LEDGER', 'ACKNOWLEDGE'],
};

export const allowedActions = (kind: ExceptionKind): readonly ResolutionAction[] => ALLOWED[kind];

/** The 409 sentence when an action does not fit the exception, else null. */
export function actionProblem(kind: ExceptionKind, action: ResolutionAction): string | null {
  return ALLOWED[kind].includes(action)
    ? null
    : `${action} is not a way to resolve ${kind}; choose one of ${ALLOWED[kind].join(', ')}.`;
}

/** Only these actions can change money, and they do it through new ledger entries. */
export const actionNeedsLines = (action: ResolutionAction): boolean => action === 'ADJUST_LEDGER';
export const actionNeedsBooking = (action: ResolutionAction): boolean =>
  action === 'LINK_TO_BOOKING';
