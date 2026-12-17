import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

export async function auditAccessibility(page: Page) {
  const source = process.env.SHADOW_MIND_AXE_SOURCE;
  if (!source) return;
  await page.addScriptTag({ path: source });
  const issues = await page.evaluate(async () => {
    const { axe } = window as typeof window & {
      axe: {
        run: (options: {
          runOnly: string[];
        }) => Promise<{ violations: { id: string; nodes: { target: string[] }[] }[] }>;
      };
    };
    const result = await axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] });
    return result.violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.map(({ target }) => target),
    }));
  });
  expect(issues).toEqual([]);
  console.log(
    'Accessibility scan passed for ' +
      new URL(page.url()).pathname.split('/').slice(0, 2).join('/'),
  );
}
