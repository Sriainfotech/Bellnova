import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Encrypts TOTP secrets at rest with AES-256-GCM (ADR-004). The key comes from MFA_ENCRYPTION_KEY
 * (32 bytes, base64) and never reaches the database, logs or the client.
 * Format: v1.<iv base64url>.<tag base64url>.<ciphertext base64url>
 */
export class MfaCrypto {
  private readonly key: Buffer;

  constructor(base64Key: string) {
    const key = Buffer.from(base64Key, 'base64');
    if (key.length !== 32) throw new Error('MFA encryption key must be 32 bytes');
    this.key = key;
  }

  encrypt(plain: Buffer): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
    const tag = cipher.getAuthTag();
    return ['v1', iv, tag, ciphertext]
      .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
      .join('.');
  }

  decrypt(payload: string): Buffer {
    const [version, iv, tag, ciphertext] = payload.split('.');
    if (version !== 'v1' || !iv || !tag || !ciphertext) throw new Error('Unknown secret format');
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]);
  }
}
