import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';
import type { CDPSession } from '@playwright/test';
import { buildApp } from '../../apps/server/dist/app.js';
import { loadConfig } from '../../apps/server/dist/config.js';
import { SessionService } from '../../apps/server/dist/sessions/session.service.js';

const fixture = 'https://meet.google.com/shadow-mind-synthetic';
const base = 'http://127.0.0.1:3000';
const extension = resolve('apps/extension/.output/native/chrome-mv3-test');
const sustainedSeconds = Number(process.env.SHADOW_MIND_NATIVE_SECONDS ?? 65);
assert(Number.isInteger(sustainedSeconds) && sustainedSeconds >= 8 && sustainedSeconds <= 120);

// Playwright does not expose the toolbar popup as a Page. Attach to its actual Chrome target.
async function attachPopup(browser: CDPSession, targetId: string) {
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: false });
  let nextId = 0;
  return async <T>(expression: string): Promise<T> => {
    const id = ++nextId;
    const response = Promise.withResolvers<T>();
    const timeout = setTimeout(
      () => response.reject(new Error('Popup evaluation timed out')),
      5000,
    );
    const receive = (event: { sessionId: string; message: string }) => {
      if (event.sessionId !== sessionId) return;
      const message = JSON.parse(event.message);
      if (message.id !== id) return;
      if (message.error || message.result.exceptionDetails)
        response.reject(new Error('Popup evaluation failed'));
      else response.resolve(message.result.result.value as T);
    };
    browser.on('Target.receivedMessageFromTarget', receive);
    try {
      await browser.send('Target.sendMessageToTarget', {
        sessionId,
        message: JSON.stringify({
          id,
          method: 'Runtime.evaluate',
          params: { expression, returnByValue: true, userGesture: true },
        }),
      });
      return await response.promise;
    } finally {
      clearTimeout(timeout);
      browser.off('Target.receivedMessageFromTarget', receive);
    }
  };
}

const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: !process.argv.includes('--headed'),
  ignoreDefaultArgs: ['--mute-audio'],
  args: [
    `--disable-extensions-except=${extension}`,
    `--load-extension=${extension}`,
    '--enable-unsafe-extension-debugging',
  ],
});
let app: ReturnType<typeof buildApp> | undefined;
try {
  const firstWorker =
    context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 5000 }));
  const extensionId = new URL(firstWorker.url()).hostname;
  const browser = await context.browser()!.newBrowserCDPSession();
  const fixtures = resolve('tests/fixtures');
  const html = await readFile(resolve(fixtures, 'mock-meeting.html'), 'utf8');
  const pcm = await readFile(resolve(fixtures, 'sample-speech.wav'));
  let timeOffset = 0;
  const sessions = new SessionService({ now: () => Date.now() + timeOffset });
  let speechCalls = 0;
  app = buildApp(
    loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      WS_ALLOWED_ORIGINS: `chrome-extension://${extensionId}`,
    }),
    {
      language: null,
      speech: {
        async transcribe() {
          speechCalls++;
          return 'Synthetic native audio.';
        },
      },
      media: true,
      vision: false,
    },
    sessions,
  );
  await app.listen({ host: '127.0.0.1', port: 3000 });

  const meeting = context.pages()[0]!;
  await meeting.route('https://meet.google.com/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/sample-speech.wav')
      return route.fulfill({ body: pcm, contentType: 'audio/wav' });
    if (path === '/shadow-mind-synthetic')
      return route.fulfill({ body: html, contentType: 'text/html' });
    return route.fulfill({ status: 404 });
  });
  await meeting.goto(fixture);
  await meeting.getByRole('button', { name: 'Play synthetic audio' }).click();
  await expect
    .poll(() =>
      meeting.locator('audio').evaluate((audio: HTMLAudioElement) => ({
        playing: !audio.paused && audio.currentTime > 0,
        error: audio.error?.code ?? null,
      })),
    )
    .toEqual({ playing: true, error: null });

  const targets = () => browser.send('Target.getTargets');
  async function openPopup() {
    await meeting.bringToFront();
    const tabs = await browser.send('Target.getTargets', { filter: [{ type: 'tab' }] });
    const tab = tabs.targetInfos.find((entry) => entry.url === fixture);
    assert(tab, 'Synthetic meeting tab is missing');
    await browser.send('Extensions.triggerAction', { id: extensionId, targetId: tab.targetId });
    let popupId: string | undefined;
    await expect
      .poll(async () => {
        popupId = (await targets()).targetInfos.find(
          (entry) => entry.url === `chrome-extension://${extensionId}/popup.html`,
        )?.targetId;
        return popupId;
      })
      .toBeDefined();
    return attachPopup(browser, popupId!);
  }
  let popup = await openPopup();
  function popupText() {
    return popup<string>('document.body.innerText');
  }
  async function click(label: string) {
    const code = JSON.stringify(label);
    await expect
      .poll(() =>
        popup<boolean>(
          `[...document.querySelectorAll('button')].some(button => button.textContent === ${code} && !button.disabled)`,
        ),
      )
      .toBe(true);
    await popup(
      `[...document.querySelectorAll('button')].find(button => button.textContent === ${code}).click()`,
    );
  }
  async function indicators() {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent('serviceworker', { timeout: 5000 }));
    return worker.evaluate(async () => {
      const api = (
        globalThis as unknown as {
          chrome: {
            action: { getBadgeText: (details: object) => Promise<string> };
            tabCapture: { getCapturedTabs: () => Promise<{ status: string }[]> };
          };
        }
      ).chrome;
      const badge = await api.action.getBadgeText({});
      const tabs = await api.tabCapture.getCapturedTabs();
      return { badge, active: tabs.filter((tab) => tab.status === 'active').length };
    });
  }
  const capturing = { badge: 'ON', active: 1 };
  const stopped = { badge: '', active: 0 };

  await expect.poll(popupText).toContain('Connection: idle');
  await popup("document.querySelector('input[type=checkbox]').click()");
  await click('Create authorized session');
  await expect.poll(popupText).toContain('Connection: ready');
  const code = await popup<string>("document.querySelector('output').textContent.trim()");
  await popup("Object.defineProperty(navigator, 'clipboard', { value: undefined })");
  await click('Copy code');
  await expect.poll(popupText).toContain('Select the code to copy it.');
  const paired = await fetch(`${base}/api/sessions/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ version: 1, pairingCode: code }),
  });
  assert.equal(paired.status, 200);
  const viewer = (await paired.json()) as { token: string; expiresAt: number };
  await expect.poll(popupText).toContain('Companion paired');
  assert.equal(await popup('document.querySelector("output") === null'), true);

  await click('Start tab audio');
  await expect.poll(indicators).toEqual(capturing);
  await expect
    .poll(() => sessions.snapshot(viewer.token).transcripts.length, { timeout: 10000 })
    .toBeGreaterThan(0);
  const workers = await context.newPage();
  await workers.bringToFront();
  await workers.goto('chrome://serviceworker-internals/');
  await workers.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(workers.getByText('Running Status: STOPPED')).toBeVisible();
  const suspendedAt = Date.now();
  const callsBefore = speechCalls;
  await expect.poll(() => speechCalls, { timeout: 10000 }).toBeGreaterThan(callsBefore);
  await expect(workers.getByText('Running Status: STOPPED')).toBeVisible();
  await delay(Math.max(0, suspendedAt + sustainedSeconds * 1000 - Date.now()));
  assert(speechCalls >= callsBefore + Math.floor(sustainedSeconds / 8));
  popup = await openPopup();
  await expect.poll(popupText).toContain('Capture: active');
  await expect.poll(indicators).toEqual(capturing);
  await click('Pause capture');
  await expect.poll(indicators).toEqual(stopped);
  await expect.poll(() => sessions.snapshot(viewer.token).captureState).toBe('paused');
  console.log(
    `Native capture survived worker suspension, stayed active for ${sustainedSeconds}s and paused cleanly.`,
  );

  await click('Start tab audio');
  await expect.poll(indicators).toEqual(capturing);
  for (const socket of app.websocketServer.clients) socket.terminate();
  await expect.poll(popupText).toContain('Connection: disconnected');
  await expect.poll(indicators).toEqual(stopped);
  await click('Reconnect');
  await expect.poll(popupText).toContain('Connection: ready');
  await expect.poll(popupText).toContain('Companion paired');
  await expect.poll(popupText).toContain('Capture: paused');
  await expect.poll(indicators).toEqual(stopped);

  await click('Start tab audio');
  await expect.poll(indicators).toEqual(capturing);
  timeOffset = viewer.expiresAt - Date.now() + 1000;
  await expect.poll(popupText).toContain('Connection: idle');
  await expect.poll(indicators).toEqual(stopped);
  assert.throws(() => sessions.authenticate(viewer.token), /UNAUTHENTICATED/);
  console.log(
    'Native Chrome passed: consent, copy fallback, pairing, pause, disconnect, explicit reconnect and expiry.',
  );

  timeOffset = 0;
  await popup("document.querySelector('input[type=checkbox]').click()");
  await click('Create authorized session');
  await expect.poll(popupText).toContain('Connection: ready');
  await click('Start tab audio');
  await expect.poll(indicators).toEqual(capturing);
  await meeting.goto(`${fixture}?reloaded`);
  await expect.poll(indicators).toEqual(stopped);
  await expect.poll(() => sessions.size).toBe(0);
  console.log('Native capture stopped and the session ended on bound-tab navigation.');
} finally {
  await context.close();
  await app?.close();
}
