import { createHash, randomInt } from 'node:crypto';

/** Single-use recovery codes shown once at enrolment (ADR-004). Stored only as SHA-256 hashes. */
export const BACKUP_CODE_COUNT = 8;

// Crockford-style alphabet without look-alikes (no 0/O, 1/I/L).
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** "K7Q2-M4XP": 8 random characters (about 40 bits), grouped for reading. */
export function generateBackupCode(): string {
  let raw = '';
  for (let i = 0; i < 8; i++) raw += ALPHABET[randomInt(ALPHABET.length)];
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

export function generateBackupCodes(count = BACKUP_CODE_COUNT): string[] {
  const codes = new Set<string>();
  while (codes.size < count) codes.add(generateBackupCode());
  return [...codes];
}

/** Case and separator insensitive, so "k7q2 m4xp" matches "K7Q2-M4XP". */
export function normaliseBackupCode(code: string): string {
  return code.replace(/[\s-]/g, '').toUpperCase();
}

export function hashBackupCode(code: string): string {
  return createHash('sha256').update(normaliseBackupCode(code)).digest('hex');
}

export function looksLikeBackupCode(code: string): boolean {
  return /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/.test(normaliseBackupCode(code));
}
