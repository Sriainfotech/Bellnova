import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * ADR-002 (interim): the Next.js server routes under /session are a TEMPORARY exception to ADR-001
 * point 4 (no backend-for-frontend) and may do nothing but move tokens. This test fails when anyone adds
 * another route, page or file there, so the exception cannot grow unnoticed. It is deleted together with
 * the routes when the backend sets the cookie itself (option A).
 */
const TOKEN_ROUTES = ['logout', 'otp-request', 'refresh', 'verify'];

function walk(dir: string, base = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    const relative = base ? `${base}/${name}` : name;
    return statSync(full).isDirectory() ? walk(full, relative) : [relative];
  });
}

describe('the /session routes are token routes only (ADR-002)', () => {
  const sessionDir = path.join(__dirname);
  const files = walk(sessionDir).filter((f) => !f.endsWith('.test.ts'));

  it('contains exactly the four token routes and nothing else', () => {
    expect([...files].sort()).toEqual(TOKEN_ROUTES.map((r) => `${r}/route.ts`).sort());
  });

  it('has no page, layout or extra segment', () => {
    expect(files.filter((f) => !f.endsWith('/route.ts'))).toEqual([]);
    expect(files.every((f) => f.split('/').length === 2)).toBe(true);
  });
});
