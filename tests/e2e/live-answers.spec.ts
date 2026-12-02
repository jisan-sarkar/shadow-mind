import { test, expect } from '@playwright/test';
import { openCapture, sendCapture } from './support/session';

test('a paired live viewer receives one answer, pauses, and reconnects automatically', async ({
  page,
  request,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => {
    const NativeSocket = window.WebSocket;
    window.WebSocket = class extends NativeSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (new URL(url, location.href).pathname === '/ws')
          (window as Window & { liveViewerSocket?: WebSocket }).liveViewerSocket = this;
      }
    };
  });
  const seed = await request.post('/api/test/live-session');
  expect(seed.status()).toBe(201);
  const issued = (await seed.json()) as { pairingCode: string; token: string };
  const capture = await context.newPage();
  await openCapture(capture, issued.token);
  const caption = (text: string) =>
    sendCapture(capture, {
      type: 'input.caption',
      utteranceId: crypto.randomUUID(),
      text,
      final: true,
      automatic: true,
    });
  const enable = () => sendCapture(capture, { type: 'live.enable', authorizedUse: true });
  expect(await enable()).toMatchObject({ type: 'error', error: { code: 'INVALID_STATE' } });
  await page.goto('/');
  await page.getByLabel('Pairing code').fill(issued.pairingCode);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Connect session' }).click();
  await expect(page.getByText('Live answering off', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'End live session' })).toBeInViewport();
  expect(await caption('What is a cache?')).toMatchObject({
    type: 'error',
    error: { code: 'INVALID_STATE' },
  });
  expect(await enable()).toMatchObject({ type: 'ack' });
  expect(
    await sendCapture(capture, {
      type: 'capture.state',
      state: 'active',
      source: 'captions',
      authorizedUse: true,
    }),
  ).toMatchObject({ type: 'ack' });
  await expect(page.getByText('Capture active', { exact: true })).toBeVisible();
  expect(await caption('Good afternoon, everyone.')).toMatchObject({ type: 'ack' });
  await expect(page.getByRole('heading', { name: 'Waiting for a question' })).toBeVisible();
  expect(await caption('What is a cache?')).toMatchObject({ type: 'ack' });
  await expect(page.getByRole('heading', { name: 'What is a cache?' })).toBeVisible();
  await expect(page.getByText('Answer ready', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What is a cache?' })).toBeInViewport();
  await expect(
    page.locator('[aria-live="polite"]').filter({ hasText: 'Answer ready. What is a cache?' }),
  ).toHaveCount(1);
  expect(await caption('What triggers the synthetic rate limit?')).toMatchObject({ type: 'ack' });
  await expect(page.getByText(/A request limit was reached/)).toBeVisible();
  expect(await caption('What is a cache?')).toMatchObject({ type: 'ack' });
  await expect(page.getByRole('heading', { name: 'Recent answers' })).toHaveCount(0);
  expect(await caption('What is a slow request?')).toMatchObject({ type: 'ack' });
  await expect(page.getByRole('heading', { name: 'What is a slow request?' })).toBeVisible();
  await expect(page.getByText('Preparing answer')).toBeVisible();
  expect(await sendCapture(capture, { type: 'capture.state', state: 'paused' })).toMatchObject({
    type: 'ack',
  });
  await expect(page.getByText('Live answering off', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What is a slow request?' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'What is a cache?' })).toBeVisible();
  expect(await enable()).toMatchObject({ type: 'ack' });
  expect(
    await sendCapture(capture, {
      type: 'capture.state',
      state: 'active',
      source: 'captions',
      authorizedUse: true,
    }),
  ).toMatchObject({ type: 'ack' });
  await expect(page.getByText('Capture active', { exact: true })).toBeVisible();
  expect(await caption('What is another slow request?')).toMatchObject({ type: 'ack' });
  await expect(page.getByText('Preparing answer')).toBeVisible();
  await page.evaluate(() =>
    (window as Window & { liveViewerSocket?: WebSocket }).liveViewerSocket?.close(),
  );
  await expect(page.getByRole('button', { name: 'Reconnect viewer' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What is a cache?' })).toHaveCount(0);
  await expect(page.getByText('Live answering off', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What is another slow request?' })).toBeVisible();
  await expect(page.getByText('Answer interrupted', { exact: true })).toBeVisible();
  await expect(page.getByText('What is a cache?', { exact: true }).first()).toBeVisible();
  expect(await caption('What would be sent after reconnect?')).toMatchObject({
    type: 'error',
    error: { code: 'INVALID_STATE' },
  });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(320);
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(page.getByRole('heading', { name: 'What is another slow request?' })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(820);
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'End live session' }).click();
  await expect(page.getByLabel('Pairing code')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What is a cache?' })).toHaveCount(0);
});

test('replaces the companion credential after refresh and restores the same live history', async ({
  page,
  request,
  context,
}) => {
  const seed = await request.post('/api/test/live-session');
  const issued = (await seed.json()) as { pairingCode: string; token: string };
  const capture = await context.newPage();
  expect(await openCapture(capture, issued.token)).toMatchObject({ type: 'auth.ok' });
  async function pair(code: string) {
    await page.getByLabel('Pairing code').fill(`${code.slice(0, 3)} ${code.slice(3)}`);
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Connect session' }).click();
    await expect(page.getByText('Live answering off', { exact: true })).toBeVisible();
  }
  await page.goto('/live');
  await pair(issued.pairingCode);
  expect(await sendCapture(capture, { type: 'live.enable', authorizedUse: true })).toMatchObject({
    type: 'ack',
  });
  expect(
    await sendCapture(capture, {
      type: 'capture.state',
      state: 'active',
      source: 'captions',
      authorizedUse: true,
    }),
  ).toMatchObject({ type: 'ack' });
  expect(
    await sendCapture(capture, {
      type: 'input.caption',
      utteranceId: crypto.randomUUID(),
      text: 'What is a cache?',
      final: true,
      automatic: true,
    }),
  ).toMatchObject({ type: 'ack' });
  await expect(page.getByText('Answer ready', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Pairing code')).toBeVisible();
  await expect
    .poll(async () => (await sendCapture(capture, { type: 'session.sync' })).snapshot?.captureState)
    .toBe('paused');
  const renewed = await sendCapture(capture, { type: 'pairing.renew' });
  const { pairingCode } = renewed as typeof renewed & { pairingCode: string };
  expect(renewed.type).toBe('pairing.issued');
  expect(pairingCode).not.toBe(issued.pairingCode);
  await pair(pairingCode);
  await expect(page.getByRole('heading', { name: 'What is a cache?' })).toBeVisible();
  expect(
    await sendCapture(capture, {
      type: 'input.caption',
      utteranceId: crypto.randomUUID(),
      text: 'What is a queue?',
      final: true,
      automatic: true,
    }),
  ).toMatchObject({ type: 'error', error: { code: 'INVALID_STATE' } });
});
