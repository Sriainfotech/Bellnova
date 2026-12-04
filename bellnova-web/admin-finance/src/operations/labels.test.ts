import { describe, expect, it } from 'vitest';
import {
  daysLeftText,
  describeChange,
  expiryBucket,
  formatSettingValue,
  humanize,
  settingLabel,
  templateVariables,
} from './labels';

describe('humanize', () => {
  it('turns codes into words', () => {
    expect(humanize('membership.updated')).toBe('Membership updated');
    expect(humanize('SUPER_ADMIN')).toBe('Super admin');
    expect(humanize('')).toBe('');
  });
});

describe('expiryBucket', () => {
  it('groups by days remaining, matching the screen: expired, 7, 15 and 30 days', () => {
    expect(expiryBucket(-1)).toBe('expired');
    expect(expiryBucket(0)).toBe('week');
    expect(expiryBucket(7)).toBe('week');
    expect(expiryBucket(8)).toBe('fortnight');
    expect(expiryBucket(15)).toBe('fortnight');
    expect(expiryBucket(16)).toBe('month');
    expect(expiryBucket(30)).toBe('month');
    expect(expiryBucket(31)).toBeNull();
  });

  it('says it in words', () => {
    expect(daysLeftText(-1)).toBe('Expired 1 day ago');
    expect(daysLeftText(-12)).toBe('Expired 12 days ago');
    expect(daysLeftText(0)).toBe('Expires today');
    expect(daysLeftText(1)).toBe('1 day left');
    expect(daysLeftText(9)).toBe('9 days left');
  });
});

describe('settings', () => {
  it('never shows a number for a value nobody has set', () => {
    expect(formatSettingValue(undefined)).toBe('Not set yet');
  });

  it('shows a number or named weights', () => {
    expect(formatSettingValue(45)).toBe('45');
    expect(formatSettingValue({ distance: 3, rating: 1 })).toBe('Distance: 3, Rating: 1');
  });

  it('names known settings and falls back to words for new ones', () => {
    expect(settingLabel('OFFER_RESPONSE_TIMEOUT_SECONDS')).toMatch(/answer an offer/);
    expect(settingLabel('SOME_NEW_KEY')).toBe('Some new key');
  });
});

describe('change requests', () => {
  it('describes what is being changed', () => {
    expect(describeChange({ target: 'ZONE', action: 'CREATE', subject: 'Demo East Zone' })).toBe(
      'Add service zone: Demo East Zone',
    );
    expect(describeChange({ target: 'SETTING', action: 'UPDATE', subject: 'Offer timeout' })).toBe(
      'Change platform setting: Offer timeout',
    );
  });
});

describe('templateVariables', () => {
  it('lists each variable once', () => {
    expect(templateVariables('Hi {{reference}}, {{ reference }} and {{emergencyNumbers}}')).toEqual(
      ['reference', 'emergencyNumbers'],
    );
    expect(templateVariables('No variables')).toEqual([]);
  });
});
