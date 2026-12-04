import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';

import { createCapture, endViewer, openCapture, pairViewer } from './support/session';
import { auditAccessibility } from './support/accessibility';

const extensionOrigin = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

async function ticket(request: APIRequestContext, owner: string, scope?: 'context' | 'ai') {
  const response = await request.post('/api/history/access', {
    headers: { origin: extensionOrigin, authorization: 'Bearer ' + owner },
    data: scope ? { scope } : {},
  });
  expect(response.status()).toBe(200);
  return ((await response.json()) as { ticket: string }).ticket;
}

function dashboard(page: Page) {
  return page.evaluate(() => sessionStorage.getItem('shadow-mind-dashboard'));
}

test('companion context requires an explicit grant and edits the existing knowledge library', async ({
  page,
  request,
  baseURL,
}) => {
  const owner = randomBytes(32).toString('hex');
  const legacy = await ticket(request, owner);
  await page.goto('/history#' + legacy);
  await expect(page.getByText(/No matching sessions/)).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Primary navigation' })
    .getByRole('link', { name: 'Context' })
    .click();
  await expect(page.getByRole('status')).toContainText(
    'Open Context from Shadow Mind extension Settings',
  );
  const scoped = await ticket(request, owner, 'context');
  await page.goto('/context#' + scoped);
  await expect(page.getByRole('button', { name: 'Create Profile' })).toBeVisible();
  await page.getByRole('button', { name: 'Create Profile' }).click();
  await page.getByLabel('Profile name').fill('Synthetic API workshop');
  await page.getByLabel('Purpose', { exact: true }).fill('Learn the retry budget');
  await page.getByRole('button', { name: 'Save Profile' }).click();
  await expect(page.getByRole('button', { name: 'Edit Synthetic API workshop' })).toBeVisible();
  await page.getByLabel('Default profile').selectOption({ label: 'Synthetic API workshop' });
  await expect(page.getByRole('status')).toContainText('Default profile saved.');
  await page.getByRole('button', { name: 'Documents', exact: true }).click();
  await page.getByLabel('Upload document').setInputFiles({
    name: 'synthetic-context.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('The fixture retry budget is three attempts.'),
  });
  await expect(page.getByRole('button', { name: 'Preview', exact: true })).toBeEnabled({
    timeout: 12_000,
  });
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Document preview' })).toContainText(
    'three attempts',
  );
  await page.getByRole('button', { name: 'Instructions', exact: true }).click();
  await page
    .getByLabel('Instructions for sessions using this library')
    .fill('Use the workshop fixture.');
  await page.getByRole('button', { name: 'Save Instructions', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Global instructions saved.');
  const extension = await request.post('/api/knowledge', {
    headers: { origin: extensionOrigin, authorization: 'Bearer ' + owner },
    data: { type: 'list' },
  });
  expect(await extension.json()).toMatchObject({
    instructions: 'Use the workshop fixture.',
    profiles: [{ name: 'Synthetic API workshop' }],
    documents: [{ name: 'synthetic-context.txt', status: 'ready' }],
  });
  const forbidden = await request.post('/api/knowledge', {
    headers: { origin: baseURL!, authorization: 'Bearer ' + owner },
    data: { type: 'list' },
  });
  expect(forbidden.status()).toBe(403);
  const scopedDashboard = await dashboard(page);
  const settings = await request.post('/api/ai/settings', {
    headers: {
      origin: baseURL!,
      'x-shadow-mind-dashboard': scopedDashboard!,
      authorization: 'Bearer ' + 'b'.repeat(43),
    },
    data: {},
  });
  expect(settings.status()).toBe(403);
});

test('managed web AI configuration preserves separate extension and backend admin authorization', async ({
  page,
  request,
}) => {
  const owner = randomBytes(32).toString('hex');
  await page.goto('/settings#' + (await ticket(request, owner, 'ai')));
  const admin = page.getByLabel('Backend admin token');
  await expect(admin).toHaveAttribute('type', 'password');
  await admin.fill('z'.repeat(43));
  await page.getByRole('button', { name: 'Unlock settings' }).click();
  await expect(page.getByRole('alert')).toContainText('rejected the admin token');
  await admin.fill('b'.repeat(43));
  await page.getByRole('button', { name: 'Unlock settings' }).click();
  await expect(page.getByLabel('AI provider')).toBeVisible();
  await expect(page.getByLabel('AI provider')).toBeFocused();
  const key = page.getByLabel('GroqCloud API key', { exact: true });
  await expect(key).toHaveAttribute('type', 'password');
  await expect(key).toHaveValue('');
  await page.getByRole('link', { name: 'Server and about' }).click();
  await page.getByRole('button', { name: 'Test server connection' }).click();
  await expect(page.getByRole('status')).toHaveText('Backend reachable.');
  await page.getByText('Troubleshooting and about', { exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download diagnostics' }).click();
  expect((await download).suggestedFilename()).toBe('shadow-mind-diagnostics.json');
});

test('all primary areas and settings categories reflow across desktop and mobile widths', async ({
  page,
  request,
  context,
}) => {
  test.setTimeout(90_000);
  const owner = randomBytes(32).toString('hex');
  await page.goto('/context#' + (await ticket(request, owner, 'context')));
  await expect(page.getByRole('button', { name: 'Create Profile' })).toBeVisible();
  for (const path of [
    '/live',
    '/context',
    '/history',
    '/usage',
    '/usage?view=settings',
    '/settings?section=data',
    '/practice',
  ]) {
    await page.goto(path);
    await expect(page.locator('main h1')).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Primary navigation' });
    await expect(nav.getByRole('link')).toHaveText([
      'Workspace',
      'Context',
      'History',
      'Usage',
      'Settings',
    ]);
    for (const [width, height] of [
      [320, 568],
      [360, 740],
      [390, 780],
      [480, 720],
      [568, 280],
      [768, 800],
      [1024, 800],
      [1280, 800],
      [1440, 900],
      [1920, 1080],
    ]) {
      await page.setViewportSize({ width: width!, height: height! });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBe(width);
      await expect(nav.getByRole('link', { name: 'Settings', exact: true })).toBeInViewport();
    }
  }
  await page.goto('/settings');
  await page.setViewportSize({ width: 320, height: 690 });
  const settings = page.getByRole('navigation', { name: 'Settings categories' });
  await expect(settings.getByRole('link')).toHaveCount(6);
  for (const link of await settings.getByRole('link').all()) {
    await link.click();
    await expect(link).toHaveAttribute('aria-current', 'page');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  }
  await settings.getByRole('link', { name: 'Appearance', exact: true }).click();
  for (const theme of ['dark', 'light', 'system']) {
    await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption(theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  }
  const shots = process.env.SHADOW_MIND_UI_SHOTS;
  await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('dark');
  await auditAccessibility(page);
  if (shots)
    await page.screenshot({ path: resolve(shots, 'phase9-settings-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('link', { name: 'Context', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Create Profile' })).toBeVisible();
  await page.getByRole('button', { name: 'Create Profile' }).click();
  await auditAccessibility(page);
  if (shots) await page.screenshot({ path: resolve(shots, 'phase9-context.png'), fullPage: true });

  const issued = await createCapture(request);
  const capture = await context.newPage();
  await openCapture(capture, issued.token);
  await page.getByRole('link', { name: 'Workspace', exact: true }).click();
  await pairViewer(page, issued.pairingCode);
  const ask = page.getByRole('form', { name: 'Ask AI' });
  await ask.getByRole('textbox').fill('How do I set a small retry budget for a queue?');
  await ask.getByRole('checkbox').check();
  await ask.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Completed draft.')).toBeVisible();
  await auditAccessibility(page);
  if (shots)
    await page.screenshot({ path: resolve(shots, 'phase9-workspace.png'), fullPage: true });
  await endViewer(page);
});
