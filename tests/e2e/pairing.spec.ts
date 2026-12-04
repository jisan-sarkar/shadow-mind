import { PROTOCOL_VERSION } from '../../packages/shared/dist/index.js';
import { expect, test } from '@playwright/test';
import { createCapture, endViewer, pairViewer } from './support/session';

test('validates numeric pairing, submits with Enter, and rejects code replay', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.getByRole('region', { name: 'Connect to your session' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const code = page.getByLabel('Pairing code');
  const connect = page.getByRole('button', { name: 'Connect', exact: true });
  await expect(code).toBeFocused();
  await expect(connect).toBeDisabled();
  await code.fill('01234x');
  await expect(page.getByText('Use exactly six digits.')).toBeVisible();
  await expect(code).toHaveAccessibleDescription(
    /Enter the six-digit code.*Use exactly six digits/,
  );
  await expect(connect).toBeDisabled();
  await page.route('**/api/sessions/pair', async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ pairingCode: '012345' });
    await route.fulfill({
      status: 404,
      json: { error: { code: 'PAIRING_UNAVAILABLE', retryable: false } },
    });
  });
  await code.fill('012 345');
  await code.press('Enter');
  await expect(page.getByRole('alert')).toContainText('This code is unavailable');
  await expect(code).toHaveAccessibleDescription(/This code is unavailable/);
  await expect(code).toBeFocused();
  await page.unroute('**/api/sessions/pair');
  const capture = await createCapture(request);
  await pairViewer(page, capture.pairingCode);
  const replay = await request.post('/api/sessions/pair', {
    data: { version: PROTOCOL_VERSION, pairingCode: capture.pairingCode },
  });
  expect(replay.status()).toBe(404);
  await endViewer(page);
});

test('redirects retired companion routes to the pairing screen', async ({ page }) => {
  for (const path of ['/session', '/practice/coach', '/practice/progress']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/live$/);
    await expect(page.getByRole('heading', { name: 'Connect to your session' })).toBeVisible();
    await expect(page.getByRole('checkbox')).toHaveCount(0);
  }
});

test('keeps the recovery action reachable after a route render fails', async ({ page }) => {
  const liveModule = '**/src/pages/LivePage.tsx*';
  await page.route(liveModule, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: 'export default function BrokenFixture() { throw new Error("Synthetic render failure"); }',
    }),
  );
  await page.setViewportSize({ width: 320, height: 240 });
  await page.goto('/live');
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
  await expect(page.getByRole('main')).toBeFocused();
  const recover = page.getByRole('link', { name: 'Return to pairing' });
  await expect(recover).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.unroute(liveModule);
  await recover.press('Enter');
  await expect(page.getByLabel('Pairing code')).toBeFocused();
});

test('keeps the saved appearance and prevents duplicate keyboard submissions', async ({
  page,
  request,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => localStorage.setItem('shadow-mind.theme', 'light'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  for (const [width, height] of [
    [320, 360],
    [360, 720],
    [568, 280],
    [768, 900],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.getByRole('button', { name: 'Connect', exact: true }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByLabel('Pairing code').press('Shift+Tab');
  await expect(
    page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('link', { name: 'Settings', exact: true }),
  ).toBeFocused();
  const skip = page.getByRole('link', { name: 'Skip to content' });
  for (let index = 0; index < 6; index++) await page.keyboard.press('Shift+Tab');
  await expect(skip).toBeFocused();
  await skip.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();

  const capture = await createCapture(request);
  let releasePair!: () => void;
  const pending = new Promise<void>((resolve) => {
    releasePair = resolve;
  });
  let requests = 0;
  await page.route('**/api/sessions/pair', async (route) => {
    requests++;
    await pending;
    await route.continue();
  });
  const input = page.getByLabel('Pairing code');
  await input.fill(capture.pairingCode);
  await input.press('Enter');
  await expect(page.getByRole('button', { name: 'Connecting…' })).toBeDisabled();
  await input.press('Enter');
  releasePair();
  await expect(page.getByRole('region', { name: 'Live answers' })).toBeFocused();
  expect(requests).toBe(1);
  await endViewer(page);
});
