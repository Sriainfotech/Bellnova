import { describe, expect, it } from 'vitest';
import { GUIDES } from './guides';
import { SCREENS } from './registry';

/** Screens that need no help text: sign-in screens and the "access denied" page explain themselves. */
const WITHOUT_GUIDE = new Set(['AU-12']);

describe('screen guides', () => {
  const needing = SCREENS.filter((s) => s.area !== 'auth' && !WITHOUT_GUIDE.has(s.id));

  it('every console screen has plain-language help, so a new screen cannot ship without it', () => {
    const missing = needing.filter((s) => !GUIDES[s.id]).map((s) => s.id);
    expect(missing).toEqual([]);
  });

  it('has no help for a screen that does not exist', () => {
    const known = new Set(SCREENS.map((s) => s.id));
    expect(Object.keys(GUIDES).filter((id) => !known.has(id))).toEqual([]);
  });

  it('answers all four questions, in sentences', () => {
    for (const [id, guide] of Object.entries(GUIDES)) {
      for (const [field, text] of Object.entries(guide)) {
        expect(text.trim().length, `${id}.${field}`).toBeGreaterThan(3);
        expect(text.trim().endsWith('.'), `${id}.${field} should end with a full stop`).toBe(true);
      }
    }
  });
});
