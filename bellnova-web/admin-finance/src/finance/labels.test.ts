import { describe, expect, it } from 'vitest';
import {
  formatMoney,
  gatewayModeLabel,
  paymentStateLabel,
  paymentStateTone,
  rupeesToPaise,
  signedRupeesToPaise,
  tariffStatusLabel,
} from './labels';

describe('money formatting (whole paise in, rupees out)', () => {
  it('formats with Indian digit grouping and two decimals', () => {
    expect(formatMoney(0)).toBe('₹0.00');
    expect(formatMoney(5)).toBe('₹0.05');
    expect(formatMoney(123456)).toBe('₹1,234.56');
    expect(formatMoney(12345678900)).toBe('₹12,34,56,789.00');
  });

  it('keeps the sign of a negative amount and shows a dash when there is none', () => {
    expect(formatMoney(-15000)).toBe('−₹150.00');
    expect(formatMoney(null)).toBe('—');
    expect(formatMoney(undefined)).toBe('—');
  });
});

describe('what a person types becomes whole paise', () => {
  it('accepts rupees with up to two decimals, commas and the rupee sign', () => {
    expect(rupeesToPaise('150')).toBe(15000);
    expect(rupeesToPaise('150.5')).toBe(15050);
    expect(rupeesToPaise('₹1,250.05')).toBe(125005);
  });

  it('refuses anything that is not an amount', () => {
    for (const text of ['', 'abc', '1.234', '-5', '1..2', '12 34x']) {
      expect(rupeesToPaise(text)).toBeNull();
    }
  });

  it('allows a minus sign on a ledger line but never zero', () => {
    expect(signedRupeesToPaise('-250')).toBe(-25000);
    expect(signedRupeesToPaise('250')).toBe(25000);
    expect(signedRupeesToPaise('0')).toBeNull();
    expect(signedRupeesToPaise('-')).toBeNull();
  });
});

describe('wording', () => {
  it('names a mock gateway out loud', () => {
    expect(gatewayModeLabel('mock')).toMatch(/Mock payment gateway/);
    expect(gatewayModeLabel('not_configured')).toMatch(/No payment gateway/);
  });

  it('turns codes into words and draws attention to what needs a person', () => {
    expect(paymentStateLabel('AWAITING_CAPTURE')).toBe('Awaiting capture');
    expect(paymentStateTone('AWAITING_CAPTURE')).toBe('warning');
    expect(paymentStateTone('CAPTURED')).toBe('success');
    expect(tariffStatusLabel('ACTIVE')).toBe('Published');
    expect(paymentStateLabel('SOMETHING_NEW')).toBe('SOMETHING_NEW');
  });
});
