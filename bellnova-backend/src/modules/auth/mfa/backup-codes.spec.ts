import {
  BACKUP_CODE_COUNT,
  generateBackupCodes,
  hashBackupCode,
  looksLikeBackupCode,
  normaliseBackupCode,
} from './backup-codes';

describe('backup codes', () => {
  it('generates 8 unique, readable codes', () => {
    const codes = generateBackupCodes();
    expect(codes).toHaveLength(BACKUP_CODE_COUNT);
    expect(new Set(codes).size).toBe(BACKUP_CODE_COUNT);
    for (const code of codes) {
      expect(code).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
      expect(looksLikeBackupCode(code)).toBe(true);
    }
  });

  it('hashes case- and separator-insensitively and never stores the code', () => {
    const hash = hashBackupCode('K7Q2-M4XP');
    expect(hash).toHaveLength(64);
    expect(hashBackupCode('k7q2 m4xp')).toBe(hash);
    expect(hash).not.toContain('K7Q2');
    expect(normaliseBackupCode(' k7q2-m4xp ')).toBe('K7Q2M4XP');
  });

  it('does not mistake a 6-digit TOTP code for a backup code', () => {
    expect(looksLikeBackupCode('123456')).toBe(false);
  });
});
