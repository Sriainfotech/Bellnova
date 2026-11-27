/**
 * Phone numbers are stored and exchanged in E.164 format (e.g. +919876543210).
 * The platform pilots in India but is multi-country ready (FTS §17), so the
 * country code is always explicit.
 */
export const E164_PATTERN = /^\+[1-9]\d{7,14}$/;

export const E164_MESSAGE = 'phone must be in E.164 format, e.g. +919876543210';

/** Masks a phone number for display, keeping the country code and last 4 digits. */
export function maskPhone(phone: string): string {
  if (phone.length <= 7) return '****';
  return `${phone.slice(0, 3)}${'*'.repeat(phone.length - 7)}${phone.slice(-4)}`;
}
