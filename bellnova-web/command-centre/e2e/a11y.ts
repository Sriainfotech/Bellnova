import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/**
 * Accessibility gate used by every browser test of a screen: WCAG 2.2 A/AA and best-practice rules must
 * produce ZERO violations. Every new screen adds a call to this (see docs/milestones/MILESTONE_7_PLAN.md).
 */
export async function expectNoA11yViolations(page: Page, screen: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  const summary = results.violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help}\n` +
      v.nodes
        .slice(0, 3)
        .map((n) => `   ${n.target.join(' ')}`)
        .join('\n'),
  );
  expect(summary, `Accessibility violations on "${screen}":\n${summary.join('\n')}`).toEqual([]);
}
