/**
 * Fare calculation as a pure function (decision M4-D2, OQ-020).
 * All money is integer paise; see docs/milestones/MILESTONE_4_PLAN.md §2.
 * No values live here: every rate comes from a tariff plan entered by finance.
 */

export interface TariffComponents {
  baseFarePaise: number;
  includedKm: number;
  perKmPaise: number;
  waitingFreeMinutes: number;
  waitingPerMinutePaise: number;
  categoryMultiplier: number;
  crewEquipmentChargePaise: number;
  nightSurchargePercent: number;
  /** "HH:MM" local time, or null when there is no night surcharge window. */
  nightStart: string | null;
  nightEnd: string | null;
  taxPercent: number;
}

export type AdjustmentKind = 'TOLL' | 'PARKING' | 'ADDITIONAL_CHARGE' | 'DISCOUNT' | 'CORRECTION';

const ADJUSTMENT_LABELS: Record<AdjustmentKind, string> = {
  TOLL: 'Toll (at actuals)',
  PARKING: 'Parking (at actuals)',
  ADDITIONAL_CHARGE: 'Additional charge (approved)',
  DISCOUNT: 'Discount (authorised)',
  CORRECTION: 'Correction (authorised)',
};

/** Tolls and parking are passed through at actuals and are not taxed. */
export const PASS_THROUGH_KINDS: ReadonlySet<AdjustmentKind> = new Set(['TOLL', 'PARKING']);

export interface FareInputs {
  distanceKm: number;
  waitingMinutes: number;
  /** Trip start (ON_TRIP) for the night window; booking time for estimates. */
  tripStart: Date;
  timeZone: string;
  adjustments: { kind: AdjustmentKind; amountPaise: number }[];
}

export type FareLineCode =
  | 'BASE_FARE'
  | 'DISTANCE'
  | 'WAITING'
  | 'CATEGORY_MULTIPLIER'
  | 'CREW_EQUIPMENT'
  | 'NIGHT_SURCHARGE'
  | 'ADDITIONAL_CHARGE'
  | 'DISCOUNT'
  | 'CORRECTION'
  | 'TAX'
  | 'TOLL'
  | 'PARKING'
  | 'ROUNDING';

export interface FareLine {
  code: FareLineCode;
  description: string;
  amountPaise: number;
}

export interface FareResult {
  lines: FareLine[];
  taxablePaise: number;
  taxPaise: number;
  passThroughPaise: number;
  roundingPaise: number;
  totalPaise: number;
  isNight: boolean;
}

/** Half-up rounding to whole paise, symmetric for negative amounts. */
export const roundPaise = (value: number): number =>
  Math.sign(value) * Math.round(Math.abs(value) + Number.EPSILON);

const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** Local minutes after midnight of `instant` in `timeZone`. */
export function localMinutes(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value);
  const minute = Number(parts.find((p) => p.type === 'minute')?.value);
  return hour * 60 + minute;
}

/** Whether `instant` falls in [start, end) local time; the window may cross midnight. */
export function isInNightWindow(
  instant: Date,
  timeZone: string,
  start: string | null,
  end: string | null,
): boolean {
  if (!start || !end) return false;
  const t = localMinutes(instant, timeZone);
  const s = toMinutes(start);
  const e = toMinutes(end);
  if (s === e) return false;
  return s < e ? t >= s && t < e : t >= s || t < e;
}

const km = (value: number): string => value.toFixed(2);

export function calculateFare(tariff: TariffComponents, inputs: FareInputs): FareResult {
  if (inputs.distanceKm < 0 || inputs.waitingMinutes < 0) {
    throw new Error('Distance and waiting time cannot be negative');
  }
  const lines: FareLine[] = [];
  const add = (code: FareLineCode, description: string, amount: number) => {
    const amountPaise = roundPaise(amount);
    if (amountPaise !== 0 || code === 'BASE_FARE') lines.push({ code, description, amountPaise });
    return amountPaise;
  };

  const billableKm = Math.max(0, inputs.distanceKm - tariff.includedKm);
  const billableWait = Math.max(0, Math.ceil(inputs.waitingMinutes) - tariff.waitingFreeMinutes);

  const base = add(
    'BASE_FARE',
    `Base fare (includes ${km(tariff.includedKm)} km)`,
    tariff.baseFarePaise,
  );
  const distance = add(
    'DISTANCE',
    `${km(billableKm)} km beyond included distance (of ${km(inputs.distanceKm)} km)`,
    billableKm * tariff.perKmPaise,
  );
  const waiting = add(
    'WAITING',
    `${billableWait} waiting min beyond ${tariff.waitingFreeMinutes} free min`,
    billableWait * tariff.waitingPerMinutePaise,
  );
  const beforeMultiplier = base + distance + waiting;
  const multiplierDelta = add(
    'CATEGORY_MULTIPLIER',
    `Service category multiplier ×${tariff.categoryMultiplier}`,
    beforeMultiplier * (tariff.categoryMultiplier - 1),
  );
  const core = beforeMultiplier + multiplierDelta;
  const crew = add('CREW_EQUIPMENT', 'Crew / equipment charge', tariff.crewEquipmentChargePaise);

  const isNight =
    tariff.nightSurchargePercent > 0 &&
    isInNightWindow(inputs.tripStart, inputs.timeZone, tariff.nightStart, tariff.nightEnd);
  const night = isNight
    ? add(
        'NIGHT_SURCHARGE',
        `Night surcharge ${tariff.nightSurchargePercent}%`,
        ((core + crew) * tariff.nightSurchargePercent) / 100,
      )
    : 0;

  let taxableAdjustments = 0;
  let passThrough = 0;
  for (const adjustment of inputs.adjustments) {
    if (!Number.isInteger(adjustment.amountPaise))
      throw new Error('Adjustments must be whole paise');
    if (PASS_THROUGH_KINDS.has(adjustment.kind)) {
      if (adjustment.amountPaise < 0) throw new Error('Tolls and parking cannot be negative');
      passThrough += add(
        adjustment.kind,
        ADJUSTMENT_LABELS[adjustment.kind],
        adjustment.amountPaise,
      );
    } else {
      if (adjustment.kind === 'DISCOUNT' && adjustment.amountPaise > 0) {
        throw new Error('A discount must be a negative amount');
      }
      if (adjustment.kind === 'ADDITIONAL_CHARGE' && adjustment.amountPaise < 0) {
        throw new Error('An additional charge must be a positive amount');
      }
      taxableAdjustments += add(
        adjustment.kind,
        ADJUSTMENT_LABELS[adjustment.kind],
        adjustment.amountPaise,
      );
    }
  }

  const taxable = core + crew + night + taxableAdjustments;
  if (taxable < 0) throw new Error('Adjustments cannot make the fare negative');
  const tax = add('TAX', `Tax ${tariff.taxPercent}%`, (taxable * tariff.taxPercent) / 100);

  const unrounded = taxable + tax + passThrough;
  const total = Math.round(unrounded / 100) * 100;
  const rounding = add('ROUNDING', 'Rounding to the nearest rupee', total - unrounded);

  return {
    lines,
    taxablePaise: taxable,
    taxPaise: tax,
    passThroughPaise: passThrough,
    roundingPaise: rounding,
    totalPaise: total,
    isNight,
  };
}

/**
 * Splits a billed fare between the platform and the partner (M4-D4).
 * Partner payable = taxable − platform fee + pass-through; rounding stays with
 * the platform. Tax is payable by the invoicing entity (merchant of record, OQ-015).
 */
export function splitRevenue(
  fare: Pick<
    FareResult,
    'taxablePaise' | 'taxPaise' | 'passThroughPaise' | 'roundingPaise' | 'totalPaise'
  >,
  agreement: { platformFeePercent: number; platformFeeFixedPaise: number },
): {
  platformFeePaise: number;
  partnerPayablePaise: number;
  taxPayablePaise: number;
  platformRevenuePaise: number;
} {
  const platformFee = Math.min(
    fare.taxablePaise,
    roundPaise((fare.taxablePaise * agreement.platformFeePercent) / 100) +
      agreement.platformFeeFixedPaise,
  );
  const partnerPayable = fare.taxablePaise - platformFee + fare.passThroughPaise;
  const platformRevenue = platformFee + fare.roundingPaise;
  return {
    platformFeePaise: platformFee,
    partnerPayablePaise: partnerPayable,
    taxPayablePaise: fare.taxPaise,
    platformRevenuePaise: platformRevenue,
  };
}
