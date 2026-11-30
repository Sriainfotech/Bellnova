import {
  calculateFare,
  type FareInputs,
  isInNightWindow,
  roundPaise,
  splitRevenue,
  type TariffComponents,
} from './fare-calculator';

/** Illustrative test values only — real tariffs are entered by finance. */
const tariff = (overrides: Partial<TariffComponents> = {}): TariffComponents => ({
  baseFarePaise: 50_000, // ₹500
  includedKm: 5,
  perKmPaise: 2_000, // ₹20 / km
  waitingFreeMinutes: 10,
  waitingPerMinutePaise: 300, // ₹3 / min
  categoryMultiplier: 1,
  crewEquipmentChargePaise: 0,
  nightSurchargePercent: 0,
  nightStart: null,
  nightEnd: null,
  taxPercent: 0,
  ...overrides,
});

const DAY = new Date('2026-12-01T06:30:00Z'); // 12:00 IST
const NIGHT = new Date('2026-12-01T18:30:00Z'); // 00:00 IST (next day)

const inputs = (overrides: Partial<FareInputs> = {}): FareInputs => ({
  distanceKm: 5,
  waitingMinutes: 0,
  tripStart: DAY,
  timeZone: 'Asia/Kolkata',
  adjustments: [],
  ...overrides,
});

const line = (result: ReturnType<typeof calculateFare>, code: string) =>
  result.lines.find((l) => l.code === code)?.amountPaise ?? 0;

describe('calculateFare', () => {
  it('charges only the base fare within the included distance', () => {
    const r = calculateFare(tariff(), inputs({ distanceKm: 4.2 }));
    expect(r.totalPaise).toBe(50_000);
    expect(r.lines.map((l) => l.code)).toEqual(['BASE_FARE']);
  });

  it('charges distance beyond the included km', () => {
    const r = calculateFare(tariff(), inputs({ distanceKm: 12.5 }));
    expect(line(r, 'DISTANCE')).toBe(15_000); // 7.5 km × ₹20
    expect(r.totalPaise).toBe(65_000);
  });

  it('charges waiting beyond the free minutes, rounding partial minutes up', () => {
    const r = calculateFare(tariff(), inputs({ waitingMinutes: 14.2 }));
    expect(line(r, 'WAITING')).toBe(1_500); // ceil(14.2)=15 − 10 = 5 min × ₹3
  });

  it('applies the category multiplier to base, distance and waiting only', () => {
    const r = calculateFare(
      tariff({ categoryMultiplier: 1.5, crewEquipmentChargePaise: 20_000 }),
      inputs({ distanceKm: 10 }),
    );
    // (500 + 100) × 1.5 = 900, + crew 200
    expect(line(r, 'CATEGORY_MULTIPLIER')).toBe(30_000);
    expect(r.taxablePaise).toBe(110_000);
  });

  it('adds the night surcharge on core + crew/equipment inside a window crossing midnight', () => {
    const t = tariff({
      nightSurchargePercent: 20,
      nightStart: '22:00',
      nightEnd: '06:00',
      crewEquipmentChargePaise: 10_000,
    });
    expect(calculateFare(t, inputs({ tripStart: DAY })).isNight).toBe(false);
    const night = calculateFare(t, inputs({ tripStart: NIGHT }));
    expect(night.isNight).toBe(true);
    expect(line(night, 'NIGHT_SURCHARGE')).toBe(12_000); // 20% of (500 + 100)
  });

  it('taxes the taxable part but passes tolls and parking through untaxed', () => {
    const r = calculateFare(
      tariff({ taxPercent: 5 }),
      inputs({
        adjustments: [
          { kind: 'TOLL', amountPaise: 7_500 },
          { kind: 'PARKING', amountPaise: 2_000 },
          { kind: 'ADDITIONAL_CHARGE', amountPaise: 10_000 },
        ],
      }),
    );
    expect(r.taxablePaise).toBe(60_000);
    expect(r.taxPaise).toBe(3_000);
    expect(r.passThroughPaise).toBe(9_500);
    expect(r.totalPaise).toBe(72_500);
  });

  it('rounds the total to the nearest rupee with a visible rounding line', () => {
    const r = calculateFare(tariff({ baseFarePaise: 50_037, taxPercent: 5 }), inputs());
    // 500.37 + 25.0185 → tax 25.02 → 525.39 → 525.00
    expect(r.taxPaise).toBe(2_502);
    expect(line(r, 'ROUNDING')).toBe(-39);
    expect(r.totalPaise).toBe(52_500);
    expect(r.lines.reduce((sum, l) => sum + l.amountPaise, 0)).toBe(r.totalPaise);
  });

  it('applies discounts before tax and refuses a negative fare', () => {
    const r = calculateFare(
      tariff({ taxPercent: 10 }),
      inputs({ adjustments: [{ kind: 'DISCOUNT', amountPaise: -10_000 }] }),
    );
    expect(r.taxablePaise).toBe(40_000);
    expect(r.taxPaise).toBe(4_000);
    expect(() =>
      calculateFare(
        tariff(),
        inputs({ adjustments: [{ kind: 'DISCOUNT', amountPaise: -60_000 }] }),
      ),
    ).toThrow('negative');
  });

  it.each([
    [{ kind: 'DISCOUNT' as const, amountPaise: 100 }, 'discount'],
    [{ kind: 'ADDITIONAL_CHARGE' as const, amountPaise: -100 }, 'additional charge'],
    [{ kind: 'TOLL' as const, amountPaise: -1 }, 'Tolls'],
    [{ kind: 'TOLL' as const, amountPaise: 10.5 }, 'whole paise'],
  ])('rejects invalid adjustment %o', (adjustment, message) => {
    expect(() => calculateFare(tariff(), inputs({ adjustments: [adjustment] }))).toThrow(message);
  });

  it('sums its lines exactly to the total in every case', () => {
    for (let i = 0; i < 200; i += 1) {
      const t = tariff({
        baseFarePaise: 10_000 + i * 37,
        perKmPaise: 1_000 + i,
        categoryMultiplier: 1 + (i % 7) / 10,
        crewEquipmentChargePaise: (i % 3) * 5_000,
        taxPercent: i % 2 ? 5 : 18,
      });
      const r = calculateFare(t, inputs({ distanceKm: (i * 1.37) % 60, waitingMinutes: i % 25 }));
      expect(r.lines.reduce((sum, l) => sum + l.amountPaise, 0)).toBe(r.totalPaise);
      expect(r.totalPaise % 100).toBe(0);
    }
  });
});

describe('isInNightWindow', () => {
  it('handles same-day windows and empty windows', () => {
    expect(isInNightWindow(DAY, 'Asia/Kolkata', '11:00', '13:00')).toBe(true);
    expect(isInNightWindow(DAY, 'Asia/Kolkata', '13:00', '14:00')).toBe(false);
    expect(isInNightWindow(DAY, 'Asia/Kolkata', null, null)).toBe(false);
  });
});

describe('roundPaise', () => {
  it('rounds half away from zero symmetrically', () => {
    expect(roundPaise(2.5)).toBe(3);
    expect(roundPaise(-2.5)).toBe(-3);
    expect(roundPaise(2.4999)).toBe(2);
  });
});

describe('splitRevenue', () => {
  const fare = calculateFare(
    tariff({ taxPercent: 5 }),
    inputs({ distanceKm: 10, adjustments: [{ kind: 'TOLL', amountPaise: 5_000 }] }),
  );

  it('balances: platform revenue + partner payable + tax = total', () => {
    const split = splitRevenue(fare, { platformFeePercent: 12.5, platformFeeFixedPaise: 1_000 });
    expect(split.platformRevenuePaise + split.partnerPayablePaise + split.taxPayablePaise).toBe(
      fare.totalPaise,
    );
    expect(split.platformFeePaise).toBe(8_500); // 12.5% of ₹600 = ₹75, + fixed ₹10
  });

  it('passes tolls to the partner in full', () => {
    const split = splitRevenue(fare, { platformFeePercent: 0, platformFeeFixedPaise: 0 });
    expect(split.partnerPayablePaise).toBe(fare.taxablePaise + 5_000);
  });

  it('never takes more than the taxable fare as platform fee', () => {
    const split = splitRevenue(fare, { platformFeePercent: 100, platformFeeFixedPaise: 1_000_000 });
    expect(split.platformFeePaise).toBe(fare.taxablePaise);
    expect(split.partnerPayablePaise).toBe(5_000);
  });
});
