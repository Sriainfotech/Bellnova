import {
  base32Decode,
  base32Encode,
  formatManualKey,
  hotp,
  otpauthUri,
  totp,
  verifyTotp,
} from './totp';
import { MfaCrypto } from './mfa-crypto';

// RFC 6238 Appendix B, SHA-1 seed. 8-digit reference values; the last 6 digits are the 6-digit code.
const SEED = Buffer.from('12345678901234567890', 'ascii');
const VECTORS: [number, string][] = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
  [20000000000, '65353130'],
];

describe('TOTP (RFC 6238)', () => {
  it.each(VECTORS)('matches the RFC test vector at T=%i', (seconds, expected8) => {
    expect(hotp(SEED, Math.floor(seconds / 30), 8)).toBe(expected8);
    expect(totp(SEED, seconds * 1000)).toBe(expected8.slice(-6));
  });

  it('accepts the previous, current and next step only', () => {
    const now = 1_700_000_000_000;
    const step = Math.floor(now / 30000);
    expect(verifyTotp(SEED, hotp(SEED, step - 1), null, now)).toBe(step - 1);
    expect(verifyTotp(SEED, hotp(SEED, step), null, now)).toBe(step);
    expect(verifyTotp(SEED, hotp(SEED, step + 1), null, now)).toBe(step + 1);
    expect(verifyTotp(SEED, hotp(SEED, step - 2), null, now)).toBeNull();
    expect(verifyTotp(SEED, hotp(SEED, step + 2), null, now)).toBeNull();
  });

  it('refuses a step that was already used (replay)', () => {
    const now = 1_700_000_000_000;
    const step = Math.floor(now / 30000);
    const code = hotp(SEED, step);
    expect(verifyTotp(SEED, code, step, now)).toBeNull();
    expect(verifyTotp(SEED, hotp(SEED, step + 1), step, now)).toBe(step + 1);
  });

  it('rejects malformed codes', () => {
    expect(verifyTotp(SEED, '12345', null)).toBeNull();
    expect(verifyTotp(SEED, 'abcdef', null)).toBeNull();
  });

  it('round-trips base32 and builds an otpauth URI', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('MZXW 6YTB OI').toString()).toBe('foobar');
    const uri = otpauthUri(SEED, 'Console ****0001');
    expect(uri.startsWith('otpauth://totp/BELNOVA%3AConsole')).toBe(true);
    expect(uri).toContain(`secret=${base32Encode(SEED)}`);
    expect(formatManualKey(SEED)).toMatch(/^([A-Z2-7]{4} )+[A-Z2-7]{1,4}$/);
  });
});

describe('MfaCrypto', () => {
  const key = Buffer.alloc(32, 7).toString('base64');

  it('encrypts and decrypts a secret, with a fresh IV each time', () => {
    const crypto = new MfaCrypto(key);
    const a = crypto.encrypt(SEED);
    const b = crypto.encrypt(SEED);
    expect(a).not.toBe(b);
    expect(a).not.toContain(SEED.toString('base64url'));
    expect(crypto.decrypt(a).equals(SEED)).toBe(true);
  });

  it('detects tampering and the wrong key', () => {
    const crypto = new MfaCrypto(key);
    const payload = crypto.encrypt(SEED);
    const parts = payload.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => crypto.decrypt(parts.join('.'))).toThrow();
    expect(() => new MfaCrypto(Buffer.alloc(32, 8).toString('base64')).decrypt(payload)).toThrow();
  });

  it('refuses a key of the wrong length', () => {
    expect(() => new MfaCrypto(Buffer.alloc(16).toString('base64'))).toThrow();
  });
});
