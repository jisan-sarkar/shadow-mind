import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createCapture, openCapture, sendCapture, pairViewer, endViewer } from './support/session';

async function trackViewerSocket(page: Page) {
  await page.addInitScript(() => {
    const NativeSocket = window.WebSocket;
    window.WebSocket = class extends NativeSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (new URL(url, location.href).pathname === '/ws') {
          const viewer = window as Window & {
            liveViewerSocket?: WebSocket;
            dropLiveRevision?: boolean;
          };
          viewer.liveViewerSocket = this;
          this.addEventListener('message', (event) => {
            if (viewer.dropLiveRevision && JSON.parse(String(event.data)).type === 'live.delta') {
              viewer.dropLiveRevision = false;
              event.stopImmediatePropagation();
            }
          });
        }
      }
    };
  });
}
async function closeViewerSocket(page: Page) {
  await page.evaluate(() =>
    (window as Window & { liveViewerSocket?: WebSocket }).liveViewerSocket?.close(),
  );
}

test('a paired live viewer receives one answer, pauses, and reconnects automatically', async ({
  page,
  request,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await trackViewerSocket(page);
  const seed = await request.post('/api/test/live-session');
  expect(seed.status()).toBe(201);
  const issued = (await seed.json()) as { pairingCode: string; token: string };
  const capture = await context.newPage();
  await openCapture(capture, issued.token);
  let activation = crypto.randomUUID();
  const caption = (text: string) =>
    sendCapture(capture, {
      type: 'input.caption',
      activation,
      utteranceId: crypto.randomUUID(),
      text,
      final: true,
      automatic: true,
    });
  const enable = () => sendCapture(capture, { type: 'live.enable', authorizedUse: true });
  expect(await enable()).toMatchObject({ type: 'error', error: { code: 'INVALID_STATE' } });
  await page.goto('/');
  await pairViewer(page, issued.pairingCode);
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Disconnect' })).toBeInViewport();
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
      activation,
      authorizedUse: true,
    }),
  ).toMatchObject({ type: 'ack' });
  await expect(page.getByText('Capture active', { exact: true })).toBeVisible();
  expect(await caption('Good afternoon, everyone.')).toMatchObject({ type: 'ack' });
  await expect(page.getByRole('heading', { name: 'Waiting for a question' })).toBeVisible();
  await page.evaluate(() => {
    (window as Window & { dropLiveRevision?: boolean }).dropLiveRevision = true;
  });
  expect(await caption('What is a cache?')).toMatchObject({ type: 'ack' });
  await expect(page.getByRole('heading', { name: 'What is a cache?' })).toBeVisible();
  await expect(page.getByText('Give a concrete example.', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What is a cache?' })).toBeInViewport();
  await expect(
    page.locator('[aria-live="polite"]').filter({ hasText: 'Answer ready. What is a cache?' }),
  ).toHaveCount(1);
  expect(await caption('What triggers the synthetic rate limit?')).toMatchObject({ type: 'ack' });
  await expect(page.getByText(/A request limit was reached/)).toBeVisible();
  expect(await caption('What is a cache?')).toMatchObject({ type: 'ack' });
  await expect(page.getByRole('heading', { name: 'What is a cache?' })).toHaveCount(1);
  expect(await caption('What is a slow request?')).toMatchObject({ type: 'ack' });
  await expect(page.getByRole('heading', { name: 'What is a slow request?' })).toBeVisible();
  await expect(page.getByText('Preparing answer', { exact: true })).toBeVisible();
  expect(await sendCapture(capture, { type: 'capture.state', state: 'paused' })).toMatchObject({
    type: 'ack',
  });
  await expect(page.getByText('Capture paused', { exact: true })).toBeVisible();
  await expect(page.getByRole('article', { name: 'What is a slow request?' })).toContainText(
    'Answer interrupted',
  );
  await expect(page.getByRole('heading', { name: 'What is a cache?' })).toBeVisible();
  activation = crypto.randomUUID();
  expect(await enable()).toMatchObject({ type: 'ack' });
  expect(
    await sendCapture(capture, {
      type: 'capture.state',
      state: 'active',
      source: 'captions',
      activation,
      authorizedUse: true,
    }),
  ).toMatchObject({ type: 'ack' });
  await expect(page.getByText('Capture active', { exact: true })).toBeVisible();
  expect(await caption('What is another slow request?')).toMatchObject({ type: 'ack' });
  await expect(page.getByText('Preparing answer', { exact: true })).toBeVisible();
  await closeViewerSocket(page);
  await expect(page.getByText('Reconnecting', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What is a cache?' })).toBeVisible();
  await expect(page.getByText('Capture paused', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What is another slow request?' })).toBeVisible();
  await expect(page.getByRole('article', { name: 'What is another slow request?' })).toContainText(
    'Answer interrupted',
  );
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
  await endViewer(page);
  await expect(page.getByLabel('Pairing code')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What is a cache?' })).toHaveCount(0);
  const next = await createCapture(request);
  await pairViewer(page, next.pairingCode);
  await expect(page.getByRole('heading', { name: 'Waiting for a question' })).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
  await endViewer(page);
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
  const activation = crypto.randomUUID();
  async function pair(code: string) {
    await pairViewer(page, `${code.slice(0, 3)} ${code.slice(3)}`);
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
      activation,
      authorizedUse: true,
    }),
  ).toMatchObject({ type: 'ack' });
  expect(
    await sendCapture(capture, {
      type: 'input.caption',
      activation,
      utteranceId: crypto.randomUUID(),
      text: 'What is a cache?',
      final: true,
      automatic: true,
    }),
  ).toMatchObject({ type: 'ack' });
  await expect(page.getByText('Give a concrete example.', { exact: false }).first()).toBeVisible();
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
      activation,
      utteranceId: crypto.randomUUID(),
      text: 'What is a queue?',
      final: true,
      automatic: true,
    }),
  ).toMatchObject({ type: 'error', error: { code: 'INVALID_STATE' } });
  expect(await sendCapture(capture, { type: 'pairing.renew' })).toMatchObject({
    type: 'pairing.issued',
  });
  await expect(page.getByRole('alert')).toContainText('Session access has ended');
  await expect(page.getByRole('region', { name: 'Live answers' })).toHaveCount(0);
});

test('keeps the reading position through streaming and resize with wide Markdown', async ({
  page,
  request,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await trackViewerSocket(page);
  await page.goto('/');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  const seed = await request.post('/api/test/live-session');
  const issued = (await seed.json()) as { pairingCode: string; token: string };
  const capture = await context.newPage();
  expect(await openCapture(capture, issued.token)).toMatchObject({ type: 'auth.ok' });
  const activation = crypto.randomUUID();
  await pairViewer(page, issued.pairingCode);
  const feed = page.getByRole('region', { name: 'Live answers' });
  await expect(feed).toBeFocused();
  expect(await sendCapture(capture, { type: 'live.enable', authorizedUse: true })).toMatchObject({
    type: 'ack',
  });
  expect(
    await sendCapture(capture, {
      type: 'capture.state',
      state: 'active',
      source: 'captions',
      activation,
      authorizedUse: true,
    }),
  ).toMatchObject({ type: 'ack' });

  const questions = [
    'What do algae eat in this synthetic layout exercise?',
    'What would a rocket carry in this synthetic layout example?',
    'What earned the team a trophy in this synthetic layout case?',
    'What types of violins are shown in this synthetic layout demo?',
  ];
  async function submit(question: string) {
    expect(
      await sendCapture(capture, {
        type: 'input.caption',
        activation,
        utteranceId: crypto.randomUUID(),
        text: question,
        final: true,
        automatic: true,
      }),
    ).toMatchObject({ type: 'ack' });
    const article = page.getByRole('article', { name: question, exact: true });
    await expect(article.getByRole('table')).toHaveCount(1);
    await expect(article.locator('pre code')).toHaveCount(1);
    await expect(article.getByText('Preparing answer', { exact: true })).toHaveCount(0);
  }
  for (const question of questions.slice(0, 3)) await submit(question);

  const row = feed.locator('[data-answer-id]').filter({
    has: page.getByRole('heading', { name: questions[1], exact: true }),
  });
  await row.evaluate((element) => {
    const scroller = element.closest('.feed')!;
    scroller.scrollTop +=
      element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + 22;
  });
  const jump = page.getByRole('button', { name: 'Jump to latest' });
  await expect(jump).toBeVisible();
  const offset = () =>
    row.evaluate(
      (element) =>
        element.getBoundingClientRect().top - element.closest('.feed')!.getBoundingClientRect().top,
    );
  const before = await offset();
  await submit(questions[3]!);
  await expect.poll(async () => Math.abs((await offset()) - before)).toBeLessThanOrEqual(2);
  await expect(page.locator('.answer-heading h2')).toHaveText([...questions].reverse());
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await expect
    .poll(() => feed.evaluate((element) => element.scrollWidth - element.clientWidth))
    .toBe(0);
  await expect
    .poll(() => row.locator('pre').evaluate((element) => element.scrollWidth - element.clientWidth))
    .toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: 'Disconnect' })).toBeInViewport();

  await page.setViewportSize({ width: 820, height: 720 });
  await expect.poll(async () => Math.abs((await offset()) - before)).toBeLessThanOrEqual(2);
  await closeViewerSocket(page);
  await expect(page.getByText('Reconnecting', { exact: true })).toBeVisible();
  await expect.poll(async () => Math.abs((await offset()) - before)).toBeLessThanOrEqual(2);
  await expect(page.getByText('Capture paused', { exact: true })).toBeVisible();
  await expect.poll(async () => Math.abs((await offset()) - before)).toBeLessThanOrEqual(2);
  await jump.click();
  await expect(feed).toBeFocused();
  await expect(jump).toHaveCount(0);
  await expect(page.getByRole('heading', { name: questions[3] })).toBeInViewport();
  await endViewer(page);
});

test('cancels disconnect and clears the viewer when the backend cannot confirm the end', async ({
  page,
  context,
  request,
}) => {
  await trackViewerSocket(page);
  const seed = await request.post('/api/test/live-session');
  const issued = (await seed.json()) as { pairingCode: string; token: string };
  const capture = await context.newPage();
  expect(await openCapture(capture, issued.token)).toMatchObject({ type: 'auth.ok' });
  await page.goto('/');
  await pairViewer(page, issued.pairingCode);
  page.once('dialog', (dialog) => {
    void dialog.dismiss();
  });
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByRole('region', { name: 'Live answers' })).toBeVisible();
  await page.routeWebSocket('**/ws', (socket) => {
    void socket.close();
  });
  await closeViewerSocket(page);
  await expect(page.getByText('Reconnecting', { exact: true })).toBeVisible();
  await endViewer(page);
  await expect(page.getByRole('alert')).toContainText('choose End or Disconnect in the extension');
  await expect(page.getByRole('region', { name: 'Live answers' })).toHaveCount(0);
  expect(await sendCapture(capture, { type: 'session.sync' })).toMatchObject({
    type: 'session.snapshot',
  });
  expect(await sendCapture(capture, { type: 'session.end' })).toMatchObject({ type: 'ack' });
});

test('gates screenshot sharing and streams Speech, Vision, and combined answers into one feed', async ({
  page,
  request,
  context,
}) => {
  const { readFile } = await import('node:fs/promises');
  const seed = await request.post('/api/test/live-session');
  const issued = (await seed.json()) as { pairingCode: string; token: string };
  const capture = await context.newPage();
  expect(await openCapture(capture, issued.token)).toMatchObject({ type: 'auth.ok' });
  await page.goto('/');
  await pairViewer(page, issued.pairingCode);
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  const vision = crypto.randomUUID();
  const speech = crypto.randomUUID();
  const frame = {
    mimeType: 'image/png',
    data: (await readFile('tests/fixtures/sample-screen.png')).toString('base64'),
  };
  const share = () =>
    sendCapture(capture, {
      type: 'vision.share',
      frame,
      activation: vision,
      authorizedUse: true,
    });
  const caption = (text: string, activation = speech) =>
    sendCapture(capture, {
      type: 'input.caption',
      utteranceId: crypto.randomUUID(),
      text,
      final: true,
      automatic: true,
      activation,
    });
  expect(await share()).toMatchObject({ type: 'error', error: { code: 'INVALID_STATE' } });
  expect(await caption('What is a cache?')).toMatchObject({
    type: 'error',
    error: { code: 'INVALID_STATE' },
  });
  expect(await sendCapture(capture, { type: 'vision.set', activation: vision })).toMatchObject({
    type: 'ack',
  });
  await expect(page.getByText('Vision ready', { exact: true })).toBeVisible();
  expect(await share()).toMatchObject({ type: 'ack' });
  await expect(page.getByRole('heading', { name: 'What does CacheStore do?' })).toBeVisible();
  await expect(page.getByText('Vision ready', { exact: true })).toBeVisible();
  expect(await share()).toMatchObject({ type: 'ack' });
  expect(await sendCapture(capture, { type: 'live.enable', authorizedUse: true })).toMatchObject({
    type: 'ack',
  });
  expect(
    await sendCapture(capture, {
      type: 'capture.state',
      state: 'active',
      source: 'captions',
      activation: speech,
      authorizedUse: true,
    }),
  ).toMatchObject({ type: 'ack' });
  expect(await caption('What is a cache?', crypto.randomUUID())).toMatchObject({
    type: 'error',
    error: { code: 'INVALID_STATE' },
  });
  expect(await caption('What would cause CacheStore to evict keys?')).toMatchObject({
    type: 'ack',
  });
  await expect(
    page.getByRole('article', { name: 'What would cause CacheStore to evict keys?' }),
  ).toContainText('Visual evidence from the authorized screenshot.');
  expect(await caption('What is a heap?')).toMatchObject({ type: 'ack' });
  await expect(page.getByRole('article', { name: 'What is a heap?' })).toContainText(
    'Give a concrete example.',
  );
  expect(await sendCapture(capture, { type: 'vision.set', activation: null })).toMatchObject({
    type: 'ack',
  });
  await expect(page.getByText('Capture active', { exact: true })).toBeVisible();
  expect(await share()).toMatchObject({ type: 'error', error: { code: 'INVALID_STATE' } });
  expect(await caption('What is a semaphore?')).toMatchObject({ type: 'ack' });
  await expect(page.getByRole('article', { name: 'What is a semaphore?' })).toContainText(
    'Give a concrete example.',
  );
  await expect(page.getByRole('heading', { name: 'What does CacheStore do?' })).toHaveCount(1);
  await endViewer(page);
});
