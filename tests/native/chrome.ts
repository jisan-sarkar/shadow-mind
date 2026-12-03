import { providerError } from '../../apps/server/dist/providers/provider-failure.js';
import { LIMITS, PROTOCOL_VERSION } from '../../packages/shared/dist/index.js';
import { RuntimeClient } from '../../apps/server/tests/runtime-client.ts';
import { RequestLimiter } from '../../apps/server/dist/sessions/session.routes.js';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';
import type { BrowserContext, CDPSession, Page } from '@playwright/test';
import { buildApp } from '../../apps/server/dist/app.js';
import { loadConfig } from '../../apps/server/dist/config.js';
import { SessionService } from '../../apps/server/dist/sessions/session.service.js';

const fixture = 'https://meet.google.com/abc-defg-hij';
const genericFixture = 'https://shadow-mind-audio.test/session';
const zoomFixture = 'https://app.zoom.us/wc/12345678901/join';
const teamsFixture =
  'https://teams.microsoft.com/l/meetup-join/19%3ameeting_synthetic%40thread.v2/0';
const meetingFixtures = [fixture, zoomFixture, teamsFixture].map((url) => new URL(url));
const serverPort = Number(process.env.SHADOW_MIND_TEST_SERVER_PORT ?? 3000);
const viewerOrigin = `http://127.0.0.1:${process.env.SHADOW_MIND_TEST_VIEWER_PORT ?? '5173'}`;
const base = `http://127.0.0.1:${serverPort}`;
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
        response.reject(new Error(`Popup evaluation failed for ${expression}`));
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

const settingsDirectory = await mkdtemp(resolve(tmpdir(), 'shadow-native-settings-'));
const settingsAdmin = randomBytes(32).toString('base64url');
const profileDirectory = await mkdtemp(resolve(tmpdir(), 'shadow-native-profile-'));
const openBrowser = () =>
  chromium.launchPersistentContext(profileDirectory, {
    channel: 'chromium',
    headless: !process.argv.includes('--headed'),
    // Keep real tab loopback samples, but end playback at the test browser's fake device.
    ignoreDefaultArgs: ['--mute-audio'],
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      '--enable-unsafe-extension-debugging',
      '--disable-audio-output',
    ],
  });
let context = await openBrowser();
let app: ReturnType<typeof buildApp> | undefined;

function fixtureAudio(page: Page) {
  return page.locator('#speech-fixture').evaluate((audio: HTMLAudioElement) => ({
    paused: audio.paused,
    time: audio.currentTime,
    error: audio.error?.code ?? null,
  }));
}

async function expectFixtureIdle(page: Page) {
  await expect.poll(() => fixtureAudio(page)).toEqual({ paused: true, time: 0, error: null });
}

async function startFixtureAudio(page: Page) {
  await expectFixtureIdle(page);
  await page.locator('#speech-fixture').evaluate((audio: HTMLAudioElement) => audio.play());
  await expect
    .poll(async () => {
      const { paused, time, error } = await fixtureAudio(page);
      return !paused && time > 0 && error === null;
    })
    .toBe(true);
}

async function stopFixtureAudio(page: Page) {
  await page.locator('#speech-fixture').evaluate((audio: HTMLAudioElement) => {
    audio.pause();
    audio.currentTime = 0;
  });
  await expectFixtureIdle(page);
}

try {
  const firstWorker =
    context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 5000 }));
  const extensionId = new URL(firstWorker.url()).hostname;
  const browser = await context.browser()!.newBrowserCDPSession();
  const fixtures = resolve('tests/fixtures');
  const html = await readFile(resolve(fixtures, 'mock-meeting.html'), 'utf8');
  let pcm = await readFile(resolve(fixtures, 'sample-speech.wav'));
  let timeOffset = 0;
  const sessions = new SessionService({ now: () => Date.now() + timeOffset });
  let speechCalls = 0;
  let visionCalls = 0;
  let rejectVision = false;

  app = buildApp(
    loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      AI_SETTINGS_PATH: resolve(settingsDirectory, 'secrets'),
      AI_SETTINGS_KEY: randomBytes(32).toString('base64url'),
      AI_ADMIN_TOKEN: settingsAdmin,
      WS_ALLOWED_ORIGINS: `chrome-extension://${extensionId},${viewerOrigin}`,
    }),
    {
      language: {
        async *stream(input) {
          if (input.system.startsWith('Extract the authorized screenshot')) {
            assert(input.image);
            const question =
              ++visionCalls === 1
                ? 'What is pictured in the synthetic tab?'
                : 'What changed in the synthetic tab?';
            yield JSON.stringify({
              readable: true,
              question,
              excerpt: `${question} A practice prompt.`,
              references: ['synthetic tab'],
              confidence: 1,
            });
          } else if (input.system.startsWith('Classify English transcript data')) {
            const { transcript } = JSON.parse(input.text) as { transcript: string };
            yield JSON.stringify(
              transcript.startsWith('What ')
                ? { kind: 'answer', question: transcript }
                : { kind: 'ignore' },
            );
          } else {
            yield '• Explain the concept in your own words.';
            yield '\n• Give a relevant example.';
          }
        },
      },
      speech: {
        async transcribe() {
          speechCalls++;
          return 'What is a cache?';
        },
      },
      async validateCapability(capability: string) {
        if (capability === 'vision' && rejectVision) throw providerError('invalid-key');
      },
      media: true,
      vision: true,
      live: true,
    },
    sessions,
    new RequestLimiter(20, 30),
  );
  await app.listen({ host: '127.0.0.1', port: serverPort });

  function routeFixtures(testBrowser: BrowserContext) {
    return testBrowser.route(
      (url) =>
        url.origin === new URL(genericFixture).origin ||
        meetingFixtures.some((meetingUrl) => meetingUrl.origin === url.origin),
      (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/sample-speech.wav')
          return route.fulfill({ body: pcm, contentType: 'audio/wav' });
        if (
          route.request().url() === genericFixture ||
          meetingFixtures.some((meetingUrl) => meetingUrl.pathname === path)
        )
          return route.fulfill({ body: html, contentType: 'text/html' });
        if (path === '/profile')
          return route.fulfill({
            body: '<title>Synthetic portal</title>',
            contentType: 'text/html',
          });
        return route.fulfill({ status: 404 });
      },
    );
  }
  const meeting = context.pages()[0]!;
  await routeFixtures(context);
  await meeting.goto(fixture);
  await expectFixtureIdle(meeting);

  const targets = () => browser.send('Target.getTargets');
  async function openPopup(source = meeting) {
    await source.bringToFront();
    const existing = (await targets()).targetInfos.find(
      (entry) => entry.url === `chrome-extension://${extensionId}/popup.html`,
    );
    if (existing) {
      const current = await attachPopup(browser, existing.targetId);
      await expect
        .poll(() =>
          current<boolean>('Boolean(document.querySelector("main.popup"))').catch(() => false),
        )
        .toBe(true);
      return current;
    }
    const tabs = await browser.send('Target.getTargets', { filter: [{ type: 'tab' }] });
    const tab = tabs.targetInfos.find((entry) => entry.url === source.url());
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
    const current = await attachPopup(browser, popupId!);
    await expect
      .poll(() =>
        current<boolean>('Boolean(document.querySelector("main.popup"))').catch(() => false),
      )
      .toBe(true);
    return current;
  }
  let popup = await openPopup();
  function popupText() {
    return popup<string>("document.body?.innerText ?? ''");
  }
  async function expectPopupFits() {
    await expect
      .poll(() =>
        popup(`(() => {
      const panel = document.querySelector('main')?.getBoundingClientRect();
      const viewport = document.documentElement;
      return {
        sized: Boolean(panel && panel.width >= 398 && innerWidth >= 398 && innerHeight >= 268),
        contained: viewport.scrollWidth <= innerWidth + 1 && viewport.scrollHeight <= innerHeight + 1,
        controls: [...document.querySelectorAll('main button, main a')].every(control => {
          const bounds = control.getBoundingClientRect();
          return bounds.width > 0 && bounds.height > 0 && bounds.left >= 0 && bounds.top >= 0 &&
            bounds.right <= innerWidth + 1 && bounds.bottom <= innerHeight + 1;
        }),
      };
    })()`),
      )
      .toEqual({ sized: true, contained: true, controls: true });
  }
  async function click(label: string) {
    const code = JSON.stringify(label);
    await expect
      .poll(() =>
        popup<boolean>(
          `[...document.querySelectorAll('button')].some(button => (button.textContent.trim() === ${code} || button.getAttribute('aria-label') === ${code}) && !button.disabled)`,
        ),
      )
      .toBe(true);
    await popup(
      `[...document.querySelectorAll('button')].find(button => (button.textContent.trim() === ${code} || button.getAttribute('aria-label') === ${code})).click()`,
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

  async function readCode() {
    let code = '';
    await expect
      .poll(async () => {
        code = await popup<string>("document.querySelector('output')?.textContent?.trim() ?? ''");
        return code;
      })
      .toMatch(/^[0-9]{3} [0-9]{3}$/);
    await expectPopupFits();
    return code;
  }
  async function authorize(action: string) {
    await click(action);
    await expect.poll(popupText).toContain('Everyone has consented');
    await expectPopupFits();
    await popup("document.querySelector('input[type=checkbox]').click()");
    await click(action === 'Share Image' ? 'Preview screenshot' : 'Start capture');
    if (action === 'Share Image') {
      await click('Share screenshot');
    }
  }
  async function pairManual(code: string) {
    const paired = await fetch(`${base}/api/sessions/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ version: PROTOCOL_VERSION, pairingCode: code.replace(' ', '') }),
    });
    assert.equal(paired.status, 200);
    const viewer = (await paired.json()) as { token: string; expiresAt: number };
    const connection = await RuntimeClient.open(base, viewerOrigin);
    assert.equal((await connection.request({ type: 'auth', token: viewer.token })).type, 'auth.ok');
    assert.equal((await connection.request({ type: 'viewer.ready' })).type, 'ack');
    const heartbeat = setInterval(() => {
      void connection.request({ type: 'ping' }).catch(() => connection.socket.terminate());
    }, 20_000);
    heartbeat.unref();
    connection.socket.once('close', () => clearInterval(heartbeat));
    await expect.poll(popupText).toContain('Connected');
    await expectPopupFits();
    return { ...viewer, connection };
  }
  async function pairWebsite(website: import('@playwright/test').Page, code: string) {
    await website.getByLabel('Pairing code').fill(code);
    await website.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(website.getByRole('region', { name: 'Live answers' })).toBeVisible();
  }

  await expect.poll(popupText).toContain('Connect companion');
  await expectPopupFits();
  let settingsTab = context.waitForEvent('page');
  await click('Settings');
  const settings = await settingsTab;
  await settings.waitForURL(`chrome-extension://${extensionId}/options.html`);
  await expect(settings.getByRole('heading', { name: 'AI Configuration' })).toBeVisible();
  await settings.getByLabel('Backend admin token').fill(settingsAdmin);
  await settings.getByRole('button', { name: 'Unlock settings' }).click();
  await expect(settings.getByLabel('AI provider')).toHaveValue('groq');
  await settings.getByLabel('AI provider').selectOption('claude');
  await expect(settings.getByLabel('Speech recognition provider')).toBeVisible();
  await expect(settings.getByLabel('Speech recognition provider')).toHaveValue('');
  const desktopViewport = settings.viewportSize() ?? { width: 1280, height: 720 };
  await settings.setViewportSize({ width: 360, height: 740 });
  await expect
    .poll(() =>
      settings.evaluate(() => {
        const { clientWidth, scrollWidth } = document.documentElement;
        return scrollWidth <= clientWidth;
      }),
    )
    .toBe(true);
  await settings.getByRole('radio', { name: 'Light' }).click();
  await expect(settings.locator('html')).toHaveAttribute('data-theme', 'light');
  await settings.reload();
  await expect(settings.getByRole('radio', { name: 'Light' })).toBeChecked();
  await settings.setViewportSize(desktopViewport);
  await settings.close();
  popup = await openPopup();
  await expect.poll(() => popup('document.documentElement.dataset.theme')).toBe('light');
  console.log(
    'Native Settings opens from the disconnected popup, authenticates, and persists appearance.',
  );
  await click('Connect');
  const code = await readCode();
  await popup("Object.defineProperty(navigator, 'clipboard', { value: undefined })");
  await click('Copy code');
  await expect.poll(popupText).toContain('Select the code to copy it.');
  const viewer = await pairManual(code);
  await expectFixtureIdle(meeting);
  assert.equal(await popup('document.querySelector("output") === null'), true);
  await click('Session actions');
  await expectPopupFits();
  await authorize('Use tab audio');
  await expect.poll(indicators).toEqual(capturing);
  await startFixtureAudio(meeting);
  await expect
    .poll(() => sessions.snapshot(viewer.token).transcripts.length, { timeout: 10000 })
    .toBeGreaterThan(0);
  settingsTab = context.waitForEvent('page');
  await click('Settings');
  const activeSettings = await settingsTab;
  await activeSettings.waitForURL(`chrome-extension://${extensionId}/options.html`);
  await expect.poll(indicators).toEqual(capturing);
  await activeSettings.close();
  popup = await openPopup();
  const openPopupTarget = (await targets()).targetInfos.find(
    (entry) => entry.url === `chrome-extension://${extensionId}/popup.html`,
  );
  if (openPopupTarget)
    await browser.send('Target.closeTarget', { targetId: openPopupTarget.targetId });
  const workers = await context.newPage();
  await workers.bringToFront();
  await workers.goto('chrome://serviceworker-internals/');
  await workers.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(workers.getByText('Running Status: STOPPED')).toBeVisible();
  const suspendedAt = Date.now();
  const callsBefore = speechCalls;
  await expect.poll(() => speechCalls, { timeout: 10000 }).toBeGreaterThan(callsBefore);
  await delay(Math.max(0, suspendedAt + sustainedSeconds * 1000 - Date.now()));
  assert(speechCalls >= callsBefore + Math.floor(sustainedSeconds / 8));
  popup = await openPopup();
  await expect.poll(popupText).toContain('Session active');
  await expectPopupFits();
  await expect.poll(indicators).toEqual(capturing);
  await click('Pause');
  await expect.poll(indicators).toEqual(stopped);
  await stopFixtureAudio(meeting);
  await expect.poll(() => sessions.snapshot(viewer.token).captureState).toBe('paused');
  console.log(`Native capture continued for ${sustainedSeconds}s after stopping the worker.`);

  await authorize('Resume');
  await expect.poll(indicators).toEqual(capturing);
  await startFixtureAudio(meeting);
  const callsBeforeDisconnect = speechCalls;
  await expect.poll(() => speechCalls, { timeout: 10000 }).toBeGreaterThan(callsBeforeDisconnect);
  for (const socket of app.websocketServer.clients) socket.terminate();
  await expect.poll(popupText).toContain('Connection lost');
  await expectPopupFits();
  await expect.poll(indicators).toEqual(stopped);
  await stopFixtureAudio(meeting);
  const callsAfterDisconnect = speechCalls;
  const reconnected = await RuntimeClient.open(base, viewerOrigin);
  assert.equal((await reconnected.request({ type: 'auth', token: viewer.token })).type, 'auth.ok');
  await reconnected.request({ type: 'viewer.ready' });
  await expect.poll(popupText).toContain('Paused');
  await expectPopupFits();
  await expect.poll(indicators).toEqual(stopped);
  await expectFixtureIdle(meeting);
  expect(speechCalls).toBe(callsAfterDisconnect);
  timeOffset = viewer.expiresAt - Date.now() + 1000;
  await expect.poll(popupText).toContain('Connect companion');
  assert.throws(() => sessions.authenticate(viewer.token), /UNAUTHENTICATED/);
  timeOffset = 0;
  console.log('Native Chrome passed: copy fallback, pause, wake/reconnect, and expiration.');

  pcm = await readFile(resolve(fixtures, 'sample-interview-question.wav'));
  for (const { href: meetingUrl, hostname } of meetingFixtures) {
    await meeting.goto(meetingUrl);
    await expectFixtureIdle(meeting);
    popup = await openPopup();
    await click('Connect');
    const liveCode = await readCode();
    const website = await context.newPage();
    await website.goto(`${viewerOrigin}/live`);
    await pairWebsite(website, liveCode);
    popup = await openPopup();
    await meeting.evaluate(() => {
      const region = document.querySelector('section[aria-label="Captions"]')!;
      region.setAttribute('role', 'region');
      for (const [text, hidden] of [
        ['What is an old caption?', false],
        ['What is a hidden caption?', true],
      ] as const) {
        const line = document.createElement('p');
        line.dir = 'auto';
        line.className = 'live-transcription-subtitle__item';
        line.dataset.tid = 'closed-caption-v2-text';
        line.textContent = text;
        line.hidden = hidden;
        region.append(line);
      }
    });
    const beforeCaptions = speechCalls;
    await authorize('Speech off');
    await expect.poll(indicators).toEqual({ badge: 'ON', active: 0 });
    await expect.poll(popupText).toContain('Waiting for captions');
    if (meetingUrl === fixture)
      await expect.poll(popupText, { timeout: 10000 }).toContain('Use tab audio');
    await meeting.waitForTimeout(1250);
    await expect(website.getByRole('heading', { name: 'What is an old caption?' })).toHaveCount(0);
    await meeting.locator('.live-transcription-subtitle__item:not([hidden])').evaluate((line) => {
      line.textContent = 'What is a process?';
    });
    await expect(website.getByRole('heading', { name: 'What is a process?' })).toBeVisible();
    await expect(
      website.getByText('Give a relevant example.', { exact: false }).first(),
    ).toBeVisible();
    await expect(website.getByText('What is a hidden caption?')).toHaveCount(0);
    assert.equal(speechCalls, beforeCaptions);
    await expectFixtureIdle(meeting);
    if (meetingUrl === fixture) {
      rejectVision = true;
      popup = await openPopup();
      await click('Vision off');
      await expect.poll(popupText).toContain('The provider rejected the API key.');
      await expect.poll(indicators).toEqual({ badge: 'ON', active: 0 });
      const resolutionPage = context.waitForEvent('page');
      await click('Open Settings');
      const providerSettings = await resolutionPage;
      await providerSettings.waitForURL(`chrome-extension://${extensionId}/options.html`);
      await providerSettings.close();
      rejectVision = false;
      await website.reload();
      await expect(website.getByLabel('Pairing code')).toBeVisible();
      popup = await openPopup();
      await expect.poll(indicators).toEqual(stopped);
      await click('Reconnect companion');
      await pairWebsite(website, await readCode());
      await expect(website.getByRole('heading', { name: 'What is a process?' })).toBeVisible();
      popup = await openPopup();
      await expect.poll(popupText).toContain('Speech off');
      await click('Vision off');
      await authorize('Share Image');
      await expect(
        website.getByRole('heading', { name: 'What is pictured in the synthetic tab?' }),
      ).toBeVisible();
      await expect.poll(indicators).toEqual(stopped);
      await expectFixtureIdle(meeting);
      await authorize('Speech off');
    }
    await click('Session actions');
    await authorize('Use tab audio');
    await expect.poll(indicators).toEqual(capturing);
    await startFixtureAudio(meeting);
    await expect(website.getByRole('heading', { name: 'What is a cache?' })).toBeVisible({
      timeout: 10000,
    });
    if (meetingUrl === fixture) {
      const visualTab = await context.newPage();
      await visualTab.goto(genericFixture);
      await expectFixtureIdle(visualTab);
      await visualTab.evaluate(() => {
        const label = document.createElement('h1');
        label.textContent = 'What changed in the synthetic tab?';
        document.body.prepend(label);
      });
      popup = await openPopup(visualTab);
      await expectPopupFits();
      await authorize('Share Image');
      await expect(
        website.getByRole('heading', { name: 'What changed in the synthetic tab?' }),
      ).toBeVisible();
      await expect.poll(indicators).toEqual(capturing);
      await visualTab.close();
      popup = await openPopup();
      await expect.poll(popupText).toContain('Vision off');
      await expect.poll(indicators).toEqual(capturing);
      website.once('dialog', (dialog) => void dialog.accept());
      await website.getByRole('button', { name: 'Disconnect' }).click();
      await expect.poll(indicators).toEqual(stopped);
      await stopFixtureAudio(meeting);
    } else {
      await meeting.goto(new URL('/profile', meetingUrl).href);
      await expect.poll(indicators).toEqual(stopped);
      website.once('dialog', (dialog) => void dialog.accept());
      await website.getByRole('button', { name: 'Disconnect' }).click();
    }
    await expect.poll(indicators).toEqual(stopped);
    await expect.poll(() => sessions.size).toBe(0);
    await expect(website.getByLabel('Pairing code')).toBeVisible();
    await website.close();
    console.log(
      `Native Live Answers passed on ${hostname}: captions first, explicit audio switch, and cleanup.`,
    );
  }
  await meeting.goto(genericFixture);
  await expectFixtureIdle(meeting);
  popup = await openPopup();
  await click('Connect');
  const genericCode = await readCode();
  const genericViewer = await context.newPage();
  await genericViewer.goto(viewerOrigin);
  await pairWebsite(genericViewer, genericCode);
  popup = await openPopup();
  await authorize('Speech off');
  await expect.poll(indicators).toEqual(capturing);
  await startFixtureAudio(meeting);
  await expect(genericViewer.getByRole('heading', { name: 'What is a cache?' })).toBeVisible();
  genericViewer.once('dialog', (dialog) => void dialog.accept());
  await genericViewer.getByRole('button', { name: 'Disconnect' }).click();
  await expect.poll(indicators).toEqual(stopped);
  await stopFixtureAudio(meeting);
  await expect.poll(() => sessions.size).toBe(0);
  await genericViewer.close();
  console.log(
    'Native audio-only fallback passed on an approved synthetic origin without a caption adapter.',
  );

  const expiryPage = await context.newPage();
  await expiryPage.goto(viewerOrigin);
  const expired = sessions.create();
  timeOffset = LIMITS.pairingTtlMs + 1000;
  await expiryPage.getByLabel('Pairing code').fill(expired.pairingCode);
  await expiryPage.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(expiryPage.getByRole('alert')).toContainText('This code is unavailable');
  sessions.terminate(expired.sessionId);
  timeOffset = 0;

  await meeting.goto(genericFixture);
  popup = await openPopup();
  await click('Connect');
  await pairWebsite(expiryPage, await readCode());
  popup = await openPopup();
  await authorize('Speech off');
  await expect.poll(indicators).toEqual(capturing);
  await startFixtureAudio(meeting);
  await expect(expiryPage.getByRole('heading', { name: 'What is a cache?' })).toBeVisible();
  timeOffset = LIMITS.sessionTtlMs + 1000;
  await expect(expiryPage.getByRole('alert')).toContainText('Session expired');
  await expect(expiryPage.getByRole('region', { name: 'Live answers' })).toHaveCount(0);
  await expect.poll(indicators).toEqual(stopped);
  await stopFixtureAudio(meeting);
  await expect.poll(() => sessions.size).toBe(0);
  await expiryPage.close();
  console.log(
    'Native companion rejected expired pairing and cleared the viewer and extension at session expiry.',
  );
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (
      String(url) !== 'https://api.groq.com/openai/v1/chat/completions' ||
      new Headers(init?.headers).get('authorization') !== 'Bearer synthetic-native-key'
    )
      return originalFetch(url, init);
    const body = JSON.parse(String(init?.body)) as { stream: boolean };
    if (body.stream) {
      return new Response(
        'data: {"choices":[{"finish_reason":"stop","delta":{"content":"ready"}}]}\n\ndata: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } },
      );
    }
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: '{"word":"ready"}' } }],
    });
  };
  try {
    const optionsUrl = `chrome-extension://${extensionId}/options.html`;
    const beforeRestart = await context.newPage();
    await beforeRestart.goto(optionsUrl);
    await beforeRestart.getByLabel('Backend admin token').fill(settingsAdmin);
    await beforeRestart.getByRole('button', { name: 'Unlock settings' }).click();
    await beforeRestart
      .getByLabel('GroqCloud API key', { exact: true })
      .fill('synthetic-native-key');
    await beforeRestart.getByRole('button', { name: 'Verify & Save' }).click();
    await expect(
      beforeRestart.getByText('Configuration verified and saved for new sessions.'),
    ).toBeVisible();
    await context.close();

    context = await openBrowser();
    await routeFixtures(context);
    const reopenedMeeting = await context.newPage();
    await reopenedMeeting.goto(fixture);
    await expectFixtureIdle(reopenedMeeting);
    await reopenedMeeting.close();
    const afterRestart = await context.newPage();
    await afterRestart.goto(optionsUrl);
    await expect(afterRestart.getByRole('radio', { name: 'Light' })).toBeChecked();
    await afterRestart.getByLabel('Backend admin token').fill(settingsAdmin);
    await afterRestart.getByRole('button', { name: 'Unlock settings' }).click();
    await expect(afterRestart.getByText('Key saved on the backend')).toBeVisible();
    await expect(afterRestart.getByLabel('GroqCloud API key', { exact: true })).toHaveValue('');
    afterRestart.once('dialog', (dialog) => void dialog.accept());
    await afterRestart
      .getByRole('button', { name: 'Remove all saved AI credentials before uninstall' })
      .click();
    await expect(
      afterRestart.getByText(
        'All saved AI credentials removed. You can now uninstall the extension.',
      ),
    ).toBeVisible();
    await expect(afterRestart.getByText('No key configured')).toBeVisible();
    console.log(
      'Native Settings verified and saved a synthetic key, kept it through Chromium restart, and cleared it with uninstall cleanup.',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
} finally {
  await context.close();
  await app?.close();
  await rm(settingsDirectory, { recursive: true, force: true });
  await rm(profileDirectory, { recursive: true, force: true });
}
