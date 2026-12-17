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
            nextLiveDelta?: 'drop' | 'reorder';
            reorderedLiveDeltas?: number;
          };
          viewer.liveViewerSocket = this;
          let held: string | undefined;
          this.addEventListener('message', (event) => {
            const data = String(event.data);
            if (JSON.parse(data).type !== 'live.delta') return;
            if (held !== undefined) {
              const older = held;
              held = undefined;
              viewer.reorderedLiveDeltas = (viewer.reorderedLiveDeltas ?? 0) + 1;
              queueMicrotask(() =>
                this.dispatchEvent(new MessageEvent('message', { data: older })),
              );
            } else if (viewer.nextLiveDelta) {
              if (viewer.nextLiveDelta === 'reorder') held = data;
              delete viewer.nextLiveDelta;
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

test('switches live views mid-answer and syncs independent input controls on a narrow companion', async ({
  page,
  request,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const seed = await request.post('/api/test/live-session');
  const issued = await seed.json();
  const capture = await context.newPage();
  await openCapture(capture, issued.token);
  await page.goto('/live');
  await pairViewer(page, issued.pairingCode);
  expect(await sendCapture(capture, { type: 'live.overlay', ready: true })).toMatchObject({
    type: 'live.snapshot',
  });
  await sendCapture(capture, { type: 'live.enable', authorizedUse: true });
  const activation = crypto.randomUUID();
  expect(
    await sendCapture(capture, {
      type: 'capture.state',
      source: 'captions',
      state: 'active',
      authorizedUse: true,
      activation,
    }),
  ).toMatchObject({ type: 'ack' });
  const question = 'What happens during a view handoff?';
  await sendCapture(capture, {
    type: 'input.caption',
    utteranceId: crypto.randomUUID(),
    activation,
    text: question,
    final: true,
    automatic: true,
  });
  const article = page.getByRole('article', { name: question });
  await expect(article).toContainText('Preparing answer');
  const cardId = await article.locator('..').getAttribute('data-answer-id');
  await page.getByLabel('Answer view').selectOption('overlay');
  await expect(page.getByText('Live answers are displayed in the In-Tab Overlay.')).toBeVisible();
  await expect(article).toHaveCount(0);
  await page.getByLabel('Answer view').selectOption('companion');
  await expect(article).toBeVisible();
  await expect(article.locator('..')).toHaveAttribute('data-answer-id', cardId!);
  await expect(article).toContainText('Give a concrete example.');
  await expect(article).not.toContainText('Answer interrupted');

  await page.getByRole('button', { name: 'Video · off' }).click();
  await expect(page.getByRole('button', { name: 'Video · Authorize in extension' })).toBeVisible();
  await sendCapture(capture, { type: 'live.controls', action: { type: 'audio', enabled: false } });
  await page.getByRole('button', { name: 'Audio · off' }).click();
  await expect(page.getByRole('button', { name: 'Audio · Authorize in extension' })).toBeVisible();
  await sendCapture(capture, { type: 'live.controls', action: { type: 'vision', enabled: false } });
  await expect(page.getByRole('button', { name: 'Video · off' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Audio · Authorize in extension' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByText('Session options', { exact: true }).click();
  await page.getByText('Appearance', { exact: true }).click();
  await page.getByLabel('Theme').selectOption('dark');
  await page.getByLabel('Answer font size').selectOption('large');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-answer-size', 'large');
  await endViewer(page);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-answer-size', 'large');
  await capture.close();
});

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
  await expect(page.getByRole('button', { name: 'End Session' })).toBeInViewport();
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
  await expect(page.getByRole('heading', { name: 'No answers yet' })).toBeVisible();
  await page.evaluate(() => {
    (window as Window & { nextLiveDelta?: 'drop' }).nextLiveDelta = 'drop';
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
  await page.evaluate(() => {
    (window as Window & { nextLiveDelta?: 'reorder' }).nextLiveDelta = 'reorder';
  });
  expect(await caption('What is a slow request?')).toMatchObject({ type: 'ack' });
  await expect(page.getByRole('heading', { name: 'What is a slow request?' })).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as Window & { reorderedLiveDeltas?: number }).reorderedLiveDeltas,
    ),
  ).toBe(1);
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
  await expect(page.getByRole('heading', { name: 'No answers yet' })).toBeVisible();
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
  // Browser engines round scroll offsets differently as text reflows across viewports.
  const positionTolerance = 3;
  await submit(questions[3]!);
  await expect
    .poll(async () => Math.abs((await offset()) - before))
    .toBeLessThanOrEqual(positionTolerance);
  await expect(page.locator('.answer-heading h2')).toHaveText(questions);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await expect
    .poll(() => feed.evaluate((element) => element.scrollWidth - element.clientWidth))
    .toBe(0);
  await expect
    .poll(() => row.locator('pre').evaluate((element) => element.scrollWidth - element.clientWidth))
    .toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: 'End Session' })).toBeInViewport();

  for (const [width, height] of [
    [568, 280],
    [768, 520],
    [1440, 550],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(async () => Math.abs((await offset()) - before))
      .toBeLessThanOrEqual(positionTolerance);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(page.getByRole('button', { name: 'End Session' })).toBeInViewport();
  }
  await closeViewerSocket(page);
  await expect(page.getByText('Reconnecting', { exact: true })).toBeVisible();
  await expect
    .poll(async () => Math.abs((await offset()) - before))
    .toBeLessThanOrEqual(positionTolerance);
  await expect(page.getByText('Capture paused', { exact: true })).toBeVisible();
  await expect
    .poll(async () => Math.abs((await offset()) - before))
    .toBeLessThanOrEqual(positionTolerance);
  await jump.click();
  await expect(feed).toBeFocused();
  await expect(jump).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 568 });
  await expect
    .poll(() =>
      feed.evaluate((element) =>
        Math.abs(element.scrollHeight - element.clientHeight - element.scrollTop),
      ),
    )
    .toBeLessThanOrEqual(2);
  await page.getByRole('button', { name: 'End Session' }).click({ trial: true });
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
  await page.getByRole('button', { name: 'End Session' }).click();
  await expect(page.getByRole('region', { name: 'Live answers' })).toBeVisible();
  await page.routeWebSocket('**/ws', (socket) => {
    void socket.close();
  });
  await page.route('**/api/sessions/end', (route) => route.abort());
  await closeViewerSocket(page);
  await expect(page.getByText('Reconnecting', { exact: true })).toBeVisible();
  await endViewer(page);
  await expect(page.getByRole('alert')).toContainText('choose End Session in the extension');
  await expect(page.getByRole('region', { name: 'Live answers' })).toHaveCount(0);
  expect(await sendCapture(capture, { type: 'session.sync' })).toMatchObject({
    type: 'session.snapshot',
  });
  expect(await sendCapture(capture, { type: 'session.end' })).toMatchObject({ type: 'ack' });
});

test('ends the paired session over HTTP when the viewer socket is lost', async ({
  page,
  context,
  request,
}) => {
  await trackViewerSocket(page);
  const seed = await request.post('/api/test/live-session');
  const { pairingCode, token } = (await seed.json()) as { pairingCode: string; token: string };
  const capture = await context.newPage();
  expect(await openCapture(capture, token)).toMatchObject({ type: 'auth.ok' });
  await page.goto('/');
  await pairViewer(page, pairingCode);
  await page.routeWebSocket('**/ws', (socket) => void socket.close());
  await closeViewerSocket(page);
  await expect(page.getByText('Reconnecting', { exact: true })).toBeVisible();
  const ended = page.waitForResponse((reply) => reply.url().endsWith('/api/sessions/end'));
  await endViewer(page);
  expect((await ended).status()).toBe(204);
  await expect(page.getByRole('alert')).toHaveText('Session ended.');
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
  await page.getByRole('button', { name: 'Pause session' }).click();
  await expect(page.getByText('Paused', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Audio · paused' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Video · paused' })).toBeDisabled();
  await expect(page.getByRole('article', { name: 'What is a heap?' })).toHaveCount(1);
  expect(await share()).toMatchObject({ type: 'error', error: { code: 'INVALID_STATE' } });
  expect(await caption('What is a lock?')).toMatchObject({
    type: 'error',
    error: { code: 'INVALID_STATE' },
  });
  await page.getByRole('button', { name: 'Resume session' }).click();
  await expect(page.getByRole('button', { name: 'Audio · Authorize in extension' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Video · Authorize in extension' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What does CacheStore do?' })).toHaveCount(1);
  expect(await caption('What was the old activation?')).toMatchObject({
    type: 'error',
    error: { code: 'INVALID_STATE' },
  });
  await endViewer(page);
});
