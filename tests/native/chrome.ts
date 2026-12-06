import { providerError } from '../../apps/server/dist/providers/provider-failure.js';
import {
  aiSettingsPaths,
  answerPreferencesKey,
  LIMITS,
  API_PATHS,
  PROTOCOL_VERSION,
} from '../../packages/shared/dist/index.js';
import { RuntimeClient } from '../../apps/server/tests/runtime-client.ts';
import { RequestLimiter } from '../../apps/server/dist/sessions/session.routes.js';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';
import type { BrowserContext, CDPSession, Page } from '@playwright/test';
import type { SessionStatus } from '../../apps/extension/session/session-state.ts';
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
const shots = process.env.SHADOW_MIND_UI_SHOTS;
const sustainedSeconds = Number(process.env.SHADOW_MIND_NATIVE_SECONDS ?? 65);
assert(Number.isInteger(sustainedSeconds) && sustainedSeconds >= 8 && sustainedSeconds <= 120);

// Playwright does not expose the toolbar popup as a Page. Attach to its actual Chrome target.
async function attachPopup(browser: CDPSession, targetId: string) {
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: false });
  let nextId = 0;
  async function send<T>(method: string, params?: object): Promise<T> {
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
      if (message.error || message.result?.exceptionDetails)
        response.reject(
          new Error(
            `Popup command failed: ${method}: ${message.error?.message ?? message.result?.exceptionDetails?.exception?.description ?? message.result?.exceptionDetails?.text ?? 'Unknown error'}`,
          ),
        );
      else response.resolve(message.result as T);
    };
    browser.on('Target.receivedMessageFromTarget', receive);
    try {
      await browser.send('Target.sendMessageToTarget', {
        sessionId,
        message: JSON.stringify({
          id,
          method,
          params,
        }),
      });
      return await response.promise;
    } finally {
      clearTimeout(timeout);
      browser.off('Target.receivedMessageFromTarget', receive);
    }
  }
  return Object.assign(
    async <T>(expression: string): Promise<T> =>
      (
        await send<{ result: { value: T } }>('Runtime.evaluate', {
          expression,
          returnByValue: true,
          userGesture: true,
        })
      ).result.value,
    {
      async screenshot(path: string) {
        const { data } = await send<{ data: string }>('Page.captureScreenshot', {
          format: 'png',
          fromSurface: true,
        });
        await writeFile(path, Buffer.from(data, 'base64'));
      },
    },
  );
}

const settingsDirectory = await mkdtemp(resolve(tmpdir(), 'shadow-native-settings-'));
const settingsAdmin = randomBytes(32).toString('base64url');
const profileDirectory = await mkdtemp(resolve(tmpdir(), 'shadow-native-profile-'));
const openBrowser = () =>
  chromium.launchPersistentContext(profileDirectory, {
    ...(process.env.SHADOW_MIND_NATIVE_EXECUTABLE
      ? { executablePath: process.env.SHADOW_MIND_NATIVE_EXECUTABLE }
      : { channel: 'chromium' }),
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
const stopBrowser = () => void context.close().catch(() => {});
if (process.send) {
  if (process.connected) process.once('disconnect', stopBrowser);
  else await context.close();
}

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

type InspectionNode = {
  nodeId: number;
  nodeName: string;
  nodeValue: string;
  attributes?: string[];
  children?: InspectionNode[];
  shadowRoots?: InspectionNode[];
};

async function overlayButton(cdp: CDPSession, label: string) {
  function find(node: InspectionNode): InspectionNode | undefined {
    if (
      node.nodeName === 'BUTTON' &&
      (node.children?.some((child) => child.nodeValue === label) ||
        node.attributes?.some(
          (attribute, index) =>
            attribute === 'aria-label' && node.attributes?.[index + 1] === label,
        ))
    )
      return node;
    for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) {
      const button = find(child);
      if (button) return button;
    }
  }
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const button = find(root);
  assert(button, `Overlay button "${label}" missing`);
  const { model } = await cdp.send('DOM.getBoxModel', { nodeId: button.nodeId });
  return {
    nodeId: button.nodeId,
    x: (model.border[0]! + model.border[4]!) / 2,
    y: (model.border[1]! + model.border[5]!) / 2,
  };
}

function overlayBounds(meeting: Page) {
  return meeting.evaluate(() => {
    const panel = [...document.documentElement.children].find(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && child.style.zIndex === '2147483646',
    );
    if (!panel || panel.style.display !== 'block') return null;
    const { x, y, width, height, right, bottom } = panel.getBoundingClientRect();
    return {
      x,
      y,
      width,
      height,
      withinViewport: x >= 0 && y >= 0 && right <= innerWidth && bottom <= innerHeight,
    };
  });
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
  const command = await firstWorker.evaluate(async () => {
    const { chrome } = globalThis as unknown as {
      chrome: { commands: { getAll: () => Promise<Array<{ name: string; shortcut: string }>> } };
    };
    return (await chrome.commands.getAll()).find(({ name }) => name === 'capture-and-answer');
  });
  assert(command, 'Capture and analyze command is registered');
  const extensionId = new URL(firstWorker.url()).hostname;
  const browser = await context.browser()!.newBrowserCDPSession();
  const fixtures = resolve('tests/fixtures');
  const html = await readFile(resolve(fixtures, 'mock-meeting.html'), 'utf8');
  let pcm = await readFile(resolve(fixtures, 'sample-speech.wav'));
  let timeOffset = 0;
  const sessions = new SessionService({ now: () => Date.now() + timeOffset });
  let speechCalls = 0;
  let visionCalls = 0;
  let visualFrame: string | undefined;
  let visionIssue: 'invalid-key' | 'model-unavailable' | undefined;
  const submitted: Array<{ images: number; text: string }> = [];
  let createGate: PromiseWithResolvers<void> | undefined;
  let answerGate: PromiseWithResolvers<void> | undefined;
  let setupFixture = false;
  let unavailableFixture = false;
  let readinessGate: PromiseWithResolvers<void> | undefined;

  app = buildApp(
    loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      AI_SETTINGS_PATH: resolve(settingsDirectory, 'secrets'),
      AI_SETTINGS_KEY: randomBytes(32).toString('base64url'),
      AI_ADMIN_TOKEN: settingsAdmin,
      KNOWLEDGE_DIRECTORY: resolve(settingsDirectory, 'knowledge'),
      WS_ALLOWED_ORIGINS: `chrome-extension://${extensionId},${viewerOrigin}`,
    }),
    {
      language: {
        async *stream(input) {
          if (input.system.startsWith('Answer the user’s request')) {
            yield 'Synthetic Ask AI answer.';
            if (answerGate) {
              await answerGate.promise;
              yield (
                '\n\n## Synthetic review · مراجعة تجريبية\n\n' +
                'Check each retry before continuing. '.repeat(18) +
                '\n\n| Input | Expected result |\n| --- | --- |\n| ذاكرة مؤقتة | Reuse a cached response |\n' +
                '\n```ts\n' +
                'const aVeryLongSyntheticIdentifierUsedToExerciseHorizontalScrolling = ' +
                '"' +
                'fixture-only-'.repeat(8) +
                '";\n```\n'
              );
            }
            if (
              (JSON.parse(input.text) as { knowledgeEvidence?: unknown[] }).knowledgeEvidence
                ?.length
            )
              yield ' OrchidCache retry guidance. [S1]';
          } else if (input.system.startsWith('Help with this explicitly submitted material')) {
            submitted.push({
              images: input.images?.length ?? Number(Boolean(input.image)),
              text: input.text,
            });
            yield 'Synthetic analysis.';
          } else if (input.system.startsWith('Extract the authorized screenshot')) {
            assert(input.image);
            visualFrame = input.image.data;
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
          } else if (input.system.startsWith('Classify transcript data')) {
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
        if (capability === 'vision' && visionIssue) throw providerError(visionIssue);
      },
      media: true,
      vision: true,
      live: true,
    },
    sessions,
    new RequestLimiter(20, 30),
  );
  app.addHook('onRequest', async (request, reply) => {
    if (request.url === aiSettingsPaths.capabilities && readinessGate) await readinessGate.promise;
    if ((setupFixture || unavailableFixture) && request.url === aiSettingsPaths.capabilities) {
      await reply.send({
        configuration: setupFixture ? 'missing' : 'unavailable',
        settingsEnabled: true,
        language: false,
        captions: false,
        audio: false,
        vision: false,
      });
      return;
    }
    if (request.method !== 'POST' || request.url !== '/api/sessions' || !createGate) return;
    await createGate.promise;
    await reply.code(503).send({ error: 'Synthetic delayed connection' });
  });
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
  async function expectToolbarPopupClosed() {
    await expect
      .poll(async () =>
        (await targets()).targetInfos.some(
          (entry) => entry.url === `chrome-extension://${extensionId}/popup.html`,
        ),
      )
      .toBe(false);
  }
  async function toolbarShot(name: string) {
    if (shots) await popup.screenshot(resolve(shots, `toolbar-${name}.png`));
  }
  async function pageShot(page: Page, name: string) {
    if (shots) await page.screenshot({ path: resolve(shots, `${name}.png`) });
  }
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
        controls: [...document.querySelectorAll('main button, main a')].filter(control => control.getClientRects().length).every(control => {
          const bounds = control.getBoundingClientRect();
          return bounds.width > 0 && bounds.height > 0 && bounds.left >= 0 && bounds.top >= 0 &&
            bounds.right <= innerWidth + 1 && bounds.bottom <= innerHeight + 1;
        }),
      };
    })()`),
      )
      .toEqual({ sized: true, contained: true, controls: true })
      .catch(async (error: unknown) => {
        console.error(
          'Native popup viewport',
          await popup(`({
          width: innerWidth,
          height: innerHeight,
          scrollWidth: document.documentElement.scrollWidth,
          scrollHeight: document.documentElement.scrollHeight,
          tab: document.documentElement.hasAttribute('data-popup-tab'),
        })`).catch(() => null),
        );
        throw error;
      });
  }
  async function click(label: string) {
    // The approved connected toolbar groups navigation in two disclosure menus.
    // Exercise the visible trigger before invoking a relocated action.
    if (
      label === 'In-Tab Overlay' &&
      (await popup<boolean>("Boolean(document.querySelector('.v617-ready'))"))
    )
      label = 'Tab Overlay';
    const connected = await popup<boolean>("Boolean(document.querySelector('.b04-popup'))");
    if (connected) {
      if (label === 'Session actions') label = 'Session options';
      if (label === 'Keyboard shortcuts') {
        await click('More actions');
        label = 'Quick commands';
      }
      if (label === 'In-Tab Overlay' || label === 'Hide overlay' || label === 'Web Companion')
        await click('Answer view');
    }
    const code = JSON.stringify(label);
    await expect
      .poll(() =>
        popup<boolean>(
          `[...document.querySelectorAll('button')].some(button => (button.textContent.trim() === ${code} || button.getAttribute('aria-label') === ${code}) && !button.disabled && button.getClientRects().length > 0)`,
        ),
      )
      .toBe(true);
    await popup(
      `[...document.querySelectorAll('button')].find(button => (button.textContent.trim() === ${code} || button.getAttribute('aria-label') === ${code}) && !button.disabled && button.getClientRects().length > 0).click()`,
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
  async function browserTitle() {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent('serviceworker', { timeout: 5000 }));
    return worker.evaluate(async () => {
      const api = (
        globalThis as unknown as {
          chrome: { action: { getTitle: (details: object) => Promise<string> } };
        }
      ).chrome;
      return api.action.getTitle({});
    });
  }
  const capturing = { badge: 'ON', active: 1 };
  const stopped = { badge: '', active: 0 };

  async function readCode() {
    await expect.poll(popupText).toContain('Open session');
    await expect.poll(popupText).not.toContain('Your pairing code');
    // Legacy protocol coverage only: the owner UI no longer exposes the
    // six-digit pairing code as its session launcher.
    let code = '';
    await expect
      .poll(async () => {
        code = await popup<string>(
          `(async () => {
            const reply = await chrome.runtime.sendMessage({ target: 'worker', command: { type: 'status' } });
            return reply.ok && reply.status.phase === 'ready' ? reply.status.pairingCode ?? '' : '';
          })()`,
        );
        return code;
      })
      .toMatch(/^[0-9]{6}$/);
    await expectPopupFits();
    return code;
  }
  async function authorize(action: string) {
    await click(action);
    await expect.poll(popupText).toContain('Everyone has consented');
    await expectPopupFits();
    if (action === 'Resume session') await toolbarShot('consent-resume');
    const consentCheckbox = 'section[aria-label="Capture authorization"] input[type="checkbox"]';
    const consentState = () =>
      popup<boolean | null>(
        `document.querySelector(${JSON.stringify(consentCheckbox)})?.checked ?? null`,
      );
    await expect.poll(consentState).toBe(false);
    await popup(`document.querySelector(${JSON.stringify(consentCheckbox)}).click()`);
    await expect.poll(consentState).toBe(true);
    const confirmation = await popup<string>(
      `document.querySelector('section[aria-label="Capture authorization"] button.primary').textContent.trim()`,
    );
    assert.match(
      confirmation,
      /^(Enable audio|Enable captions|Enable video|Allow selected text|Allow frame analysis|Resume capture)$/,
    );
    await click(confirmation);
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

  async function checkZoom(page: Page, surface: string) {
    for (const factor of [1, 1.25, 1.5, 2, 1]) {
      const actual = await page.evaluate(async (value) => {
        const tab = await chrome.tabs.getCurrent();
        if (tab?.id === undefined) throw new Error('Zoom requires an extension tab');
        await chrome.tabs.setZoom(tab.id, value);
        return chrome.tabs.getZoom(tab.id);
      }, factor);
      assert(Math.abs(actual - factor) < 0.02, `Chrome zoom expected ${factor}, got ${actual}`);
      await expectNoHorizontalOverflow(page);
      console.log(`Acceptance Chrome tab zoom ${surface} ${factor * 100}% PASS`);
    }
  }

  async function expectNoHorizontalOverflow(page: Page) {
    await expect
      .poll(() =>
        page.evaluate(() => {
          const { clientWidth, scrollWidth } = document.documentElement;
          return scrollWidth - clientWidth;
        }),
      )
      .toBeLessThanOrEqual(1);
  }

  await expect.poll(popupText).toContain('Start a session');
  await expect.poll(popupText).toContain('Ready');
  await expect.poll(popupText).toContain('General assistance');
  await expect
    .poll(() =>
      popup(
        "Array.from(document.querySelectorAll('button')).some((button) => button.textContent?.trim() === 'Create session' && button instanceof HTMLButtonElement && !button.disabled)",
      ),
    )
    .toBe(true);
  await expect
    .poll(() => popup("document.querySelector('.pre-status i')?.getAttribute('aria-hidden')"))
    .toBe('true');
  await expectPopupFits();
  await toolbarShot('disconnected');
  if (shots) {
    const readiness = await context.newPage();
    readinessGate = Promise.withResolvers<void>();
    try {
      await readiness.setViewportSize({ width: 420, height: 598 });
      await readiness.goto(`chrome-extension://${extensionId}/popup.html`);
      await expect(readiness.getByRole('heading', { name: 'Checking connection…' })).toBeVisible();
      await expect(readiness.getByRole('button', { name: 'Create session' })).toHaveCount(0);
      await pageShot(readiness, 'popup-tab-readiness-checking');
      readinessGate.resolve();
      readinessGate = undefined;
      await expect(readiness.getByRole('heading', { name: 'Start a session' })).toBeVisible();
      const profile = readiness.getByRole('button', { name: 'Context profile General assistance' });
      await profile.click();
      await expect(readiness.getByRole('option', { name: 'General assistance' })).toBeFocused();
      await pageShot(readiness, 'popup-tab-profile-list');
      await readiness.keyboard.press('Escape');
      await expect(profile).toBeFocused();
      await expect(readiness.getByRole('listbox')).toHaveCount(0);
      await readiness.getByRole('button', { name: 'Ready. View readiness details' }).click();
      await expect(readiness.getByText('Server connection', { exact: true })).toBeVisible();
      await readiness.keyboard.press('Escape');
      for (const width of [420, 320]) {
        await readiness.setViewportSize({ width, height: 598 });
        await expectNoHorizontalOverflow(readiness);
        await pageShot(readiness, `popup-tab-ready-${width}`);
      }
      unavailableFixture = true;
      await readiness.reload();
      await expect(readiness.getByRole('heading', { name: 'AI unavailable' })).toBeVisible();
      await expect(readiness.getByRole('button', { name: 'Create session' })).toHaveCount(0);
      await pageShot(readiness, 'popup-tab-ai-unavailable');
    } finally {
      readinessGate?.resolve();
      readinessGate = undefined;
      unavailableFixture = false;
      await readiness.close();
    }
    setupFixture = true;
    const setup = await context.newPage();
    try {
      await setup.goto(`chrome-extension://${extensionId}/popup.html`);
      await expect(
        setup.getByRole('heading', { name: 'Configure your AI provider' }),
      ).toBeVisible();
      await expect(setup.getByRole('button', { name: 'Configure AI' })).toBeEnabled();
      await expect(setup.getByRole('button', { name: 'Create session' })).toHaveCount(0);
      await pageShot(setup, 'popup-tab-setup-required');
    } finally {
      await setup.close();
      setupFixture = false;
    }
    popup = await openPopup();
    createGate = Promise.withResolvers<void>();
    try {
      await click('Create session');
      await expect.poll(popupText).toContain('Creating session…');
      await toolbarShot('connecting');
      await click('Cancel');
      await expect.poll(popupText).toContain('Start a session');
      assert.equal(sessions.size, 0);
      console.log('Acceptance native popup cancelled a delayed Create with no session left.');
    } finally {
      createGate.resolve();
      createGate = undefined;
    }
  }
  let settingsTab = context.waitForEvent('page');
  await click('Settings');
  const settings = await settingsTab;
  await settings.waitForURL(`chrome-extension://${extensionId}/options.html#ai`);
  await expect(settings.getByRole('heading', { name: 'AI Configuration' })).toBeVisible();
  const settingsNav = settings.getByRole('navigation', { name: 'Settings categories' });
  if (shots) {
    const start = settings.viewportSize() ?? { width: 1280, height: 720 };
    for (const [category, name] of [
      ['AI configuration', 'ai-configuration'],
      ['Capture', 'capture'],
      ['AI behavior', 'ai-behavior'],
      ['Keyboard shortcuts', 'keyboard-shortcuts'],
      ['Appearance', 'appearance'],
      ['Data and privacy', 'data-privacy'],
      ['Server and about', 'server-about'],
    ]) {
      const link = settingsNav.getByRole('link', { name: category, exact: true });
      await link.click();
      await expect(link).toHaveAttribute('aria-current', 'page');
      for (const width of [320, 390, 768, 1024, 1440, 1920]) {
        await settings.setViewportSize({ width, height: 900 });
        await expectNoHorizontalOverflow(settings);
        await expect(settings.locator('.options-content')).toBeVisible();
        console.log(`Acceptance settings ${name} ${width}x900 PASS`);
      }
      await settings.setViewportSize({ width: 1024, height: 900 });
      await settings.evaluate(() => window.scrollTo(0, 0));
      await pageShot(settings, 'settings-' + name + '-overview');
    }
    await settings.setViewportSize(start);
    await checkZoom(settings, 'settings');
  }
  await settingsNav.getByRole('link', { name: 'Keyboard shortcuts' }).click();
  await expect(settingsNav.getByRole('link', { name: 'Keyboard shortcuts' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(settings.getByRole('heading', { name: 'AI Configuration' })).toHaveCount(0);
  const shortcutSettings = settings.getByRole('region', { name: 'Keyboard Shortcuts' });
  await expect(shortcutSettings).toBeVisible();
  const screenshotShortcut = shortcutSettings.locator('dl > div').filter({
    has: settings.getByText('Analyze Screenshot', { exact: true }),
  });
  const actualCommands = await settings.evaluate(() => chrome.commands.getAll());
  const assignments = new Map(actualCommands.map(({ name, shortcut }) => [name, shortcut ?? '']));
  const commandRows = shortcutSettings.locator('[data-command-id]');
  await expect(commandRows).toHaveCount(13);
  for (const id of await commandRows.evaluateAll((rows) =>
    rows.map((row) => row.getAttribute('data-command-id')!),
  )) {
    const row = shortcutSettings.locator('[data-command-id="' + id + '"]');
    const binding = row.locator('.b10-keys');
    const value = assignments.get(id);
    await expect(binding).toHaveAttribute(
      'data-state',
      value === undefined ? 'unavailable' : value ? 'assigned' : 'unassigned',
    );
    if (value) await expect(binding.locator('kbd')).toHaveText(value.split(/\s*\+\s*/));
    else await expect(binding).toHaveText(value === undefined ? '—' : 'Unassigned');
  }
  await expect(screenshotShortcut.locator('.b10-keys')).toHaveAttribute(
    'aria-label',
    command.shortcut ? 'Shortcut: ' + command.shortcut : 'Unassigned',
  );
  await expect(shortcutSettings.getByText('Unassigned').first()).toBeVisible();
  await expect(
    shortcutSettings.getByRole('heading', { name: 'Essential shortcuts' }),
  ).toBeVisible();
  await expect(
    shortcutSettings.locator('.shortcut-essential-card .shortcut-list > div'),
  ).toHaveCount(8);
  await expect(shortcutSettings.locator('.shortcut-list > div')).toHaveCount(13);
  const moreShortcuts = shortcutSettings.locator('.shortcut-more-card');
  await expect(moreShortcuts).toBeVisible();
  await expect(
    shortcutSettings.getByText('Add Screenshot Attachment', { exact: true }),
  ).toBeHidden();
  await moreShortcuts.locator('summary').click();
  await expect(
    shortcutSettings.getByText('Add Screenshot Attachment', { exact: true }),
  ).toBeVisible();
  await expect(shortcutSettings.getByText('Focus Ask AI', { exact: true })).toBeVisible();
  await expect(moreShortcuts.locator('.shortcut-list > div')).toHaveCount(5);
  await moreShortcuts.locator('summary').click();
  const shortcutViewport = settings.viewportSize() ?? { width: 1280, height: 800 };
  for (const [width, height] of [
    [320, 640],
    [360, 740],
    [768, 900],
    [1440, 900],
  ] as const) {
    await settings.setViewportSize({ width, height });
    await expectNoHorizontalOverflow(settings);
  }
  await settings.setViewportSize(shortcutViewport);
  const shortcutPageOpening = context.waitForEvent('page');
  await shortcutSettings.getByRole('button', { name: 'Manage shortcuts' }).click();
  const shortcutDialog = shortcutSettings.getByRole('dialog', { name: 'Manage browser shortcuts' });
  await expect(shortcutDialog.getByLabel('Browser settings address')).toHaveValue(
    'chrome://extensions/shortcuts',
  );
  await shortcutDialog.getByRole('button', { name: 'Open browser settings' }).click();
  const shortcutPage = await shortcutPageOpening;
  await shortcutPage.waitForURL('chrome://extensions/shortcuts');
  await shortcutPage.close();
  await expect(shortcutSettings.locator('.b10-assignment small[role="status"]')).toContainText(
    'commands assigned',
  );
  await shortcutSettings.getByText('Having trouble with shortcuts?', { exact: true }).click();
  await expect(
    shortcutSettings.getByText('Check that the command is assigned', { exact: false }),
  ).toBeVisible();
  await expect(
    shortcutSettings.getByText(
      'Shortcuts follow the same session permissions and capture authorization requirements as on-screen controls.',
    ),
  ).toBeVisible();
  await shortcutSettings.getByText('Having trouble with shortcuts?', { exact: true }).click();
  // Exercise the actual UI's failed-read/retry branch without altering any real command assignment.
  await settings.evaluate(() => {
    const original = chrome.commands.getAll;
    chrome.commands.getAll = (() =>
      Promise.reject(new Error('Synthetic read failure'))) as typeof original;
    window.dispatchEvent(new Event('focus'));
    Object.defineProperty(window, '__restoreCommandRead', {
      configurable: true,
      value: () => {
        chrome.commands.getAll = original;
      },
    });
  });
  try {
    await expect(
      shortcutSettings.getByText('Browser assignments are unavailable.', { exact: true }),
    ).toBeVisible();
    await expect(shortcutSettings.locator('.b10-keys[data-state="unavailable"]')).toHaveCount(13);
  } finally {
    await settings.evaluate(() => {
      const fixture = window as Window & { __restoreCommandRead?: () => void };
      fixture.__restoreCommandRead?.();
      delete fixture.__restoreCommandRead;
    });
  }
  await shortcutSettings.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(shortcutSettings.locator('.b10-assignment small[role="status"]')).toContainText(
    'commands assigned',
  );
  await expect(shortcutSettings.getByRole('button', { name: 'Manage shortcuts' })).toBeFocused();
  if (shots) await shortcutSettings.screenshot({ path: resolve(shots, 'phase3-shortcuts.png') });

  await settingsNav.getByRole('link', { name: 'AI configuration' }).click();
  const desktopViewport = settings.viewportSize() ?? { width: 1280, height: 720 };
  await settings.setViewportSize({ width: 320, height: 360 });
  await expectNoHorizontalOverflow(settings);
  await settings.getByLabel('Backend admin token').fill('a'.repeat(43));
  await settings.getByRole('button', { name: 'Unlock settings' }).press('Enter');
  await expect(settings.locator('form').getByRole('alert')).toContainText(
    'rejected the admin token',
  );
  await settings.getByLabel('Backend admin token').fill(settingsAdmin);
  await settings.getByRole('button', { name: 'Unlock settings' }).click();
  const providerGroup = settings.getByRole('group', { name: 'AI provider' });
  const groqCard = providerGroup.getByRole('button', { name: /GroqCloud/ });
  await expect(groqCard).toHaveAttribute('aria-pressed', 'true');
  await expect(providerGroup).toBeFocused();
  await expect(
    settings.getByText('Based on saved provider configuration.', { exact: true }),
  ).toBeVisible();
  await pageShot(settings, 'settings-ai-configuration-unlocked');
  const openAiCard = providerGroup.getByRole('button', { name: /OpenAI/ });
  await openAiCard.click();
  await expect(openAiCard).toHaveAttribute('aria-pressed', 'true');
  await expect(settings.getByLabel('Base URL (optional)')).toHaveValue('https://api.openai.com/v1');
  await expect(settings.getByLabel('Base URL (optional)')).toHaveAttribute('readonly', '');
  await settings.getByRole('button', { name: 'Reset' }).click();
  await expect(groqCard).toHaveAttribute('aria-pressed', 'true');
  for (const provider of [/OpenAI/, /Google Gemini/, /GroqCloud/, /Anthropic Claude/]) {
    const card = providerGroup.getByRole('button', { name: provider });
    await card.click();
    await expect(card).toHaveAttribute('aria-pressed', 'true');
    await expectNoHorizontalOverflow(settings);
  }
  await settings.getByText('Advanced options', { exact: true }).click();
  await expect(settings.getByLabel('Speech recognition provider')).toBeVisible();
  await expect(settings.getByLabel('Speech recognition provider')).toHaveValue('');
  await settings.getByLabel('Speech recognition provider').selectOption('gemini');
  await expect(settings.getByLabel('Google Gemini API key', { exact: true })).toBeVisible();
  for (const [width, height] of [
    [320, 360],
    [360, 740],
    [568, 280],
    [768, 900],
    [1440, 900],
  ] as const) {
    await settings.setViewportSize({ width, height });
    await expectNoHorizontalOverflow(settings);
  }
  const companionAiTab = context.waitForEvent('page');
  await settings
    .getByRole('button', { name: 'Authorize AI configuration in Web Companion' })
    .click();
  const companionAi = await companionAiTab;
  await companionAi.getByLabel('Backend admin token').fill(settingsAdmin);
  await companionAi.getByRole('button', { name: 'Unlock settings' }).click();
  await expect(companionAi.getByRole('group', { name: 'AI provider' })).toBeVisible();
  if (shots) await companionAi.screenshot({ path: resolve(shots, 'phase9-ai-settings.png') });
  await companionAi.close();

  await settings.setViewportSize({ width: 360, height: 740 });
  await settings.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await settingsNav.getByRole('link', { name: 'Appearance' }).click();
  await expect(settings.locator('html')).toHaveCSS('color-scheme', 'dark');
  await expect(settings.getByRole('button', { name: 'Restore appearance defaults' })).toHaveCSS(
    'transition-duration',
    '0s',
  );
  // V6.17 shared foundation; check real extension controls, not a standalone mock.
  const restoreAppearance = settings.getByRole('button', { name: 'Restore appearance defaults' });
  await expect(restoreAppearance).toBeEnabled();
  await restoreAppearance.click();
  const appearanceConfirmation = settings.getByRole('dialog', {
    name: 'Restore appearance defaults',
  });
  const resetAppearance = appearanceConfirmation.getByRole('button', {
    name: 'Cancel',
    exact: true,
  });
  await expect(resetAppearance).toBeEnabled();
  await expect(settings.locator('body')).toHaveCSS('font-size', '14px');
  await expect(resetAppearance).toHaveCSS('font-weight', '550');
  await expect(resetAppearance).toHaveCSS('min-height', '38px');
  await expect(resetAppearance).toHaveCSS('border-radius', '8px');
  await expect(resetAppearance).toHaveCSS('background-color', 'rgb(29, 34, 46)');
  await expect(resetAppearance).toHaveCSS('border-top-color', 'rgb(104, 116, 138)');
  await resetAppearance.click();
  await expect(settings.getByRole('button', { name: 'large overlay size', exact: true })).toHaveCSS(
    'background-color',
    'rgb(20, 24, 33)',
  );
  await settings.evaluate(async () => {
    await chrome.storage.local.set({
      appearance: { theme: 'light', answerSize: 'medium', overlaySize: 'medium' },
    });
  });
  await expect(settings.getByLabel('Background opacity', { exact: false })).toHaveValue('85');
  await settings.getByLabel('Background opacity', { exact: false }).selectOption('75');
  await expect(settings.getByText('Appearance saved.')).toBeVisible();
  await expect(settings.getByLabel('Background opacity', { exact: false })).toHaveValue('75');
  await expect(settings.getByRole('radio', { name: 'Light' })).toHaveCount(0);
  if (shots) {
    await settings.evaluate(() => {
      const save = chrome.storage.local.set;
      chrome.storage.local.set = (() => {
        chrome.storage.local.set = save;
        return Promise.reject(new Error('Synthetic storage write failure'));
      }) as typeof save;
    });
    await settings.getByRole('button', { name: 'large answer font size', exact: true }).click();
    await expect(settings.getByRole('alert')).toContainText('Could not save');
    await expect(
      settings.getByRole('button', { name: 'medium answer font size', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await pageShot(settings, 'settings-appearance-failed-save');
  }
  await settings.getByRole('button', { name: 'large answer font size', exact: true }).click();
  await expect(settings.getByText('Appearance saved.')).toBeVisible();
  await settings.getByRole('button', { name: 'large overlay size', exact: true }).click();
  await expect(
    settings.getByRole('button', { name: 'large overlay size', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(settings.getByText('Appearance saved.')).toBeVisible();
  const beforeAppearanceReset = await settings.evaluate(async () => ({
    voice: localStorage.getItem('shadow-mind.voice-playback'),
    appearance: (await chrome.storage.local.get('appearance')).appearance,
  }));
  await restoreAppearance.click();
  await appearanceConfirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(
    settings.getByRole('button', { name: 'large overlay size', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await restoreAppearance.click();
  await appearanceConfirmation
    .getByRole('button', { name: 'Restore defaults', exact: true })
    .click();
  await expect(
    settings.getByRole('button', { name: 'medium overlay size', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    settings.getByRole('button', { name: 'medium answer font size', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(settings.getByText('Appearance saved.')).toBeVisible();
  const afterAppearanceReset = await settings.evaluate(async () => ({
    voice: localStorage.getItem('shadow-mind.voice-playback'),
    appearance: (await chrome.storage.local.get('appearance')).appearance,
  }));
  expect(afterAppearanceReset.voice === beforeAppearanceReset.voice).toBe(true);
  expect(afterAppearanceReset.appearance.overlayOpacity).toBe(85);
  expect(typeof afterAppearanceReset.appearance.overlayReset).toBe('string');
  expect(afterAppearanceReset.appearance.overlayReset).not.toBe(
    beforeAppearanceReset.appearance.overlayReset,
  );
  await settings.getByRole('button', { name: 'large answer font size', exact: true }).click();
  await expect(settings.getByText('Appearance saved.')).toBeVisible();
  await expect(settings.locator('html')).toHaveAttribute('data-theme', 'dark');
  await settingsNav.getByRole('link', { name: 'Capture' }).click();
  await expect(settings.getByRole('heading', { name: 'Appearance' })).toHaveCount(0);
  const screenshotQuality = settings.getByRole('group', { name: 'Screenshot quality' });
  const highQuality = screenshotQuality.getByRole('radio', { name: /^High quality/ });
  await highQuality.check();
  const captureFeedback = settings.locator('.b08-save');
  await expect(captureFeedback).toHaveAttribute('data-state', 'saved');
  await expect(captureFeedback).toContainText('Preferences saved.');
  await expect(settings.getByText('Capture is always opt-in', { exact: true })).toBeVisible();
  await expect.poll(indicators).toEqual(stopped);
  await settings.getByLabel('Sampling interval').selectOption('3000');
  await expect(settings.getByText('Preferences saved.')).toBeVisible();
  await settings.reload();
  await expect(settingsNav.getByRole('link', { name: 'Capture' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(highQuality).toBeChecked();
  await expect(settings.getByLabel('Sampling interval')).toHaveValue('3000');
  await expect(
    settings.getByText('A middle ground between update frequency and data usage.'),
  ).toBeVisible();
  await settings.getByLabel('Sampling interval').selectOption('5000');
  await expect(captureFeedback).toHaveAttribute('data-state', 'saved');
  await expect(
    settings.getByText('Fewer visual samples, suitable for relatively static content.'),
  ).toBeVisible();
  await settingsNav.getByRole('link', { name: 'Appearance' }).click();
  await settingsNav.getByRole('link', { name: 'Capture' }).click();
  await expect(settings.getByLabel('Sampling interval')).toHaveValue('5000');
  await expect(highQuality).toBeChecked();
  await expect.poll(indicators).toEqual(stopped);
  // Reset the cadence so this editor check leaves the timing of the capture scenarios predictable.
  await settings.getByLabel('Sampling interval').selectOption('1800');
  await expect(settings.getByText('Preferences saved.')).toBeVisible();
  if (shots) {
    await settings.setViewportSize(desktopViewport);
    await settings.screenshot({ path: resolve(shots, 'settings-capture.png') });
  }
  // A corrupted stored value must not be presented as a saved default.
  const qualityStorageKey = 'shadow-mind.screenshot-quality';
  const captureStored = await settings.evaluate(
    ([qualityKey, answerKey]) => chrome.storage.local.get([qualityKey, answerKey]),
    [qualityStorageKey, answerPreferencesKey] as const,
  );
  try {
    await settings.evaluate(
      ([qualityKey, answerKey]) =>
        chrome.storage.local.set({
          [qualityKey]: 'invalid-fixture-quality',
          [answerKey]: 'invalid-fixture-preferences',
        }),
      [qualityStorageKey, answerPreferencesKey] as const,
    );
    await settings.reload();
    await expect(captureFeedback).toHaveAttribute('data-state', 'error');
    await expect(captureFeedback).toContainText('Could not load screenshot quality.');
    await expect(captureFeedback).toContainText('Could not load preferences.');
    await expect(screenshotQuality.locator('input:checked')).toHaveCount(0);
    await expect(highQuality).toBeDisabled();
    await expect(settings.getByLabel('Sampling interval')).toBeDisabled();
    await settings.getByRole('button', { name: 'Retry quality' }).click();
    await expect(captureFeedback).toContainText('Could not load screenshot quality.');
    await settings.evaluate((stored) => chrome.storage.local.set(stored), captureStored);
    // A corrected external storage value is now observed without a stale default.
    await expect(highQuality).toBeChecked();
    await settings.getByRole('button', { name: 'Retry preferences' }).click();
    await expect(settings.getByLabel('Sampling interval')).toHaveValue('1800');
    await expect(captureFeedback).toHaveAttribute('data-state', 'idle');
    await expect.poll(indicators).toEqual(stopped);
  } finally {
    await settings.evaluate((stored) => chrome.storage.local.set(stored), captureStored);
  }
  await settingsNav.getByRole('link', { name: 'Appearance' }).click();
  await expect(settings.locator('html')).toHaveAttribute('data-theme', 'dark');
  await settings.setViewportSize({ width: 320, height: 740 });
  await expectNoHorizontalOverflow(settings);
  await settings.setViewportSize(desktopViewport);
  await settingsNav.getByRole('link', { name: 'AI behavior', exact: true }).click();
  await expect(settingsNav.getByRole('link')).toHaveCount(7);
  await expect(settings.getByRole('heading', { name: 'AI Behavior', exact: true })).toBeVisible();
  await expect(settings.getByLabel('Transcription language')).toBeVisible();
  await expect(settings.getByLabel('Response tone')).toBeVisible();
  if (shots) {
    const original = await settings.evaluate(
      (key) => chrome.storage.local.get(key),
      answerPreferencesKey,
    );
    const saved = () => settings.getByText('Preferences saved.', { exact: true }).waitFor();
    await settings.getByText('Advanced settings', { exact: true }).click();
    await settings
      .getByRole('radiogroup', { name: 'Answer mode' })
      .getByRole('radio', { name: 'On-demand' })
      .check();
    await saved();
    for (const [field, choice] of [
      ['Response tone', 'technical'],
      ['Transcription language', 'es'],
      ['Detection sensitivity', 'responsive'],
      ['Question detection language', 'fr'],
    ]) {
      await settings.getByLabel(field).selectOption(choice);
      await saved();
    }
    for (const [field, value] of [
      ['Answer language', 'Arabic'],
      ['Preferred programming language', 'TypeScript'],
    ]) {
      const input = settings.getByLabel(field, { exact: true });
      await input.fill(value);
      await input.blur();
      await saved();
    }
    for (const [field, checked] of [
      ['Use current session context', false],
      ['Prevent duplicate automatic answers', false],
      ['Adaptive answer formatting', false],
      ['Include my recorded questions', true],
      ['Exclude from automatic context', false],
    ] as const) {
      await settings.getByRole('switch', { name: field, exact: true }).setChecked(checked);
      await saved();
    }
    await settings.reload();
    await settings.getByText('Advanced settings', { exact: true }).click();
    await expect(settings.getByLabel('Preferred programming language')).toHaveValue('TypeScript');
    await expect(settings.getByLabel('Answer language')).toHaveValue('Arabic');
    await expect(settings.getByLabel('Response tone')).toHaveValue('technical');
    const stored = await settings.evaluate(
      async (key) => (await chrome.storage.local.get(key))[key],
      answerPreferencesKey,
    );
    expect(stored).toMatchObject({
      mode: 'on-demand',
      tone: 'technical',
      language: 'Arabic',
      programmingLanguage: 'TypeScript',
      intelligence: {
        transcriptionLanguage: 'es',
        sensitivity: 'responsive',
        detectionLanguage: 'fr',
        useContext: false,
        suppressDuplicates: false,
        formatAnswers: false,
        includeVoiceContext: true,
        ignoreOwnSpeech: false,
      },
    });
    await pageShot(settings, 'settings-ai-behavior-advanced-saved');
    await settingsNav.getByRole('link', { name: 'Capture', exact: true }).click();
    await settings.getByLabel('Sampling interval').selectOption('5000');
    await expect(settings.locator('.b08-save')).toHaveAttribute('data-state', 'saved');
    const storedBeforeReset = await settings.evaluate(() => chrome.storage.local.get(null));
    await settingsNav.getByRole('link', { name: 'AI behavior', exact: true }).click();
    await settings.getByRole('button', { name: 'Restore defaults', exact: true }).click();
    const reset = settings.getByRole('dialog', { name: 'Restore AI Behavior defaults?' });
    await reset.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(settings.getByLabel('Response tone')).toHaveValue('technical');
    await settings.getByRole('button', { name: 'Restore defaults', exact: true }).click();
    await reset.getByRole('button', { name: 'Restore defaults', exact: true }).click();
    await saved();
    const storedAfterReset = await settings.evaluate(() => chrome.storage.local.get(null));
    expect(storedAfterReset[answerPreferencesKey]).toMatchObject({
      mode: 'automatic',
      length: 'balanced',
      tone: 'professional',
      language: '',
      programmingLanguage: '',
      intelligence: {
        visualSampleMs: 5000,
        sensitivity: 'balanced',
        suppressDuplicates: true,
        transcriptionLanguage: '',
        detectionLanguage: '',
        useContext: true,
        formatAnswers: true,
        includeVoiceContext: false,
        ignoreOwnSpeech: true,
      },
    });
    // Compare only other existing preference/credential keys, without printing values.
    for (const key of Object.keys(storedBeforeReset)) {
      if (
        key === answerPreferencesKey ||
        !/appearance|voice|quality|credential|provider|context/i.test(key)
      )
        continue;
      expect(JSON.stringify(storedAfterReset[key]) === JSON.stringify(storedBeforeReset[key])).toBe(
        true,
      );
    }
    await settings.getByText('Advanced settings', { exact: true }).click();
    await expect(
      settings.getByRole('switch', { name: 'Exclude from automatic context' }),
    ).toBeDisabled();
    await settings.evaluate((value) => chrome.storage.local.set(value), original);
    await settings.reload();
    console.log('Acceptance settings persisted advanced AI behavior changes across reload.');
  }
  const openVoicePreferences = async () => {
    await settingsNav.getByRole('link', { name: 'Appearance', exact: true }).click();
    const voiceDetails = settings.locator('details#voice');
    await expect(voiceDetails).toBeVisible();
    if ((await voiceDetails.getAttribute('open')) === null)
      await voiceDetails.locator('summary').click();
  };
  await openVoicePreferences();
  const speedGroup = settings.getByRole('group', { name: 'Playback speed' });
  await speedGroup.getByRole('button', { name: '1.25×', exact: true }).click();
  await expect(settings.getByText('Voice preference saved.')).toBeVisible();
  await settingsNav.getByRole('link', { name: 'AI behavior', exact: true }).click();
  await settings.getByLabel('Response length').selectOption('detailed');
  await expect(settings.getByText('Preferences saved.')).toBeVisible();
  await settings.reload();
  await expect(settings.getByLabel('Response length')).toHaveValue('detailed');
  await openVoicePreferences();
  await expect(speedGroup.getByRole('button', { name: '1.25×', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await speedGroup.getByRole('button', { name: '1×', exact: true }).click();
  await expect(settings.getByText('Voice preference saved.')).toBeVisible();
  await settingsNav.getByRole('link', { name: 'AI behavior', exact: true }).click();
  await settings.getByLabel('Response length').selectOption('balanced');
  await expect(settings.getByText('Preferences saved.')).toBeVisible();
  for (const width of [320, 390, 768, 1440]) {
    await settings.setViewportSize({ width, height: 740 });
    await expectNoHorizontalOverflow(settings);
  }
  if (shots) await settings.screenshot({ path: resolve(shots, 'settings-ai-behavior.png') });
  await settings.setViewportSize({ width: 390, height: 740 });
  const mobileSettingsNav = settings.locator('.options-nav-mobile');
  await expect(mobileSettingsNav).toBeVisible();
  await mobileSettingsNav.locator('summary').click();
  await expect(mobileSettingsNav.getByRole('link', { name: 'Capture', exact: true })).toBeVisible();
  await mobileSettingsNav.getByRole('link', { name: 'Capture', exact: true }).click();
  await expect(settings).toHaveURL(/#capture$/);
  await expect(mobileSettingsNav).not.toHaveAttribute('open', '');
  await expectNoHorizontalOverflow(settings);
  await settings.setViewportSize(desktopViewport);
  await settingsNav.getByRole('link', { name: 'AI behavior', exact: true }).click();
  const companionContextTab = context.waitForEvent('page');
  await settings.getByRole('button', { name: 'Open in Web Companion' }).click();
  const knowledge = await companionContextTab;
  await knowledge.getByRole('button', { name: 'Documents', exact: true }).click();
  await knowledge.getByLabel('Upload document').setInputFiles({
    name: 'orchid.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(
      '# Retry policy\nOrchidCache connection retries are limited to three attempts.',
    ),
  });
  await expect(knowledge.getByRole('button', { name: 'Preview' })).toBeEnabled();
  await knowledge.getByRole('button', { name: 'Preview' }).click();
  await expect(knowledge.getByRole('region', { name: 'Document preview' })).toContainText(
    'three attempts',
  );
  await knowledge.getByRole('button', { name: 'Profiles', exact: true }).click();
  await knowledge.getByRole('button', { name: 'Create Profile' }).click();
  await knowledge.getByLabel('Profile name').fill('Orchid practice');
  await knowledge.getByText('Linked knowledge documents', { exact: true }).click();
  await knowledge.getByRole('checkbox', { name: 'orchid.md · ready' }).check();
  await knowledge.getByRole('button', { name: 'Save Profile' }).click();
  await knowledge.getByLabel('Default profile').selectOption({ label: 'Orchid practice' });
  await expect(knowledge.getByRole('button', { name: 'Edit Orchid practice' })).toBeVisible();
  if (shots) await knowledge.screenshot({ path: resolve(shots, 'phase6-knowledge.png') });
  await knowledge.close();
  console.log(
    'Native extension opened the existing Context library and unlocked companion AI configuration.',
  );
  await settingsNav.getByRole('link', { name: 'Data and privacy' }).click();
  const archiveTab = context.waitForEvent('page');
  await settings.getByRole('button', { name: 'Manage data and privacy' }).click();
  const archiveSettings = await archiveTab;
  await expect(archiveSettings).toHaveURL(/\/settings\?section=data$/);
  await archiveSettings.getByLabel('Session history').selectOption('7');
  await archiveSettings.getByLabel('Usage records').selectOption('7');
  await archiveSettings.getByRole('button', { name: 'Save settings' }).click();
  await expect(archiveSettings.getByText('Settings saved.')).toBeVisible();
  await archiveSettings.close();
  await expect(settings.getByRole('button', { name: 'Open session history' })).toBeEnabled();
  await expect(settings.getByRole('button', { name: 'Manage context documents' })).toBeEnabled();
  await settingsNav.getByRole('link', { name: 'Server and about' }).click();
  await settings.getByRole('button', { name: 'Test server connection' }).click();
  await expect(settings.getByText('Backend reachable.', { exact: true })).toBeVisible();
  await expect(settings.getByLabel('Backend address', { exact: true })).toHaveAttribute(
    'readonly',
    '',
  );
  await expect(settings.getByRole('button', { name: 'Copy backend address' })).toBeEnabled();
  await settings.getByText('Diagnostics', { exact: true }).click();
  const diagnosticDownload = settings.waitForEvent('download');
  await settings.getByRole('button', { name: 'Download diagnostics' }).click();
  const diagnostic = await diagnosticDownload;
  assert.equal(diagnostic.suggestedFilename(), 'shadow-mind-diagnostics.json');
  const diagnosticPath = await diagnostic.path();
  const report = JSON.parse(await readFile(diagnosticPath, 'utf8'));
  assert.equal(report.connection, 'reachable');
  assert.equal(report.protocol, PROTOCOL_VERSION);
  assert.equal(report.application, 'Shadow Mind');
  assert(Number.isFinite(Date.parse(report.checkedAt)));
  assert.deepEqual(Object.keys(report).sort(), [
    'application',
    'checkedAt',
    'connection',
    'protocol',
    'version',
  ]);
  for (const width of [320, 390, 768, 1440]) {
    await settings.setViewportSize({ width, height: 740 });
    await expectNoHorizontalOverflow(settings);
  }
  await settings.getByRole('button', { name: 'About & Help', exact: true }).click();
  const aboutDialog = settings.getByRole('dialog', { name: 'About & Help' });
  await expect(aboutDialog).toBeVisible();
  await expect(aboutDialog.getByRole('link', { name: 'Report an issue' })).toHaveAttribute(
    'href',
    'https://github.com/jisan-sarkar/shadow-mind/issues',
  );
  await aboutDialog.getByRole('button', { name: 'Close About & Help' }).click();
  await expect(aboutDialog).not.toBeVisible();
  // Intercept only the exact health endpoint. No provider or session request is mocked.
  const healthUrl = await settings.getByLabel('Backend address', { exact: true }).inputValue();
  const healthPattern = new URL(API_PATHS.health, healthUrl).href;
  await settings.route(healthPattern, (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: '{"status":"error"}' }),
  );
  try {
    await settings.getByRole('button', { name: 'Test again', exact: true }).click();
    await expect(settings.getByText('Backend unavailable.', { exact: true })).toBeVisible();
    await expect(settings.getByText('Check the following', { exact: true })).toBeVisible();
  } finally {
    await settings.unroute(healthPattern);
  }
  await settings.getByRole('button', { name: 'Test again', exact: true }).click();
  await expect(settings.getByText('Backend reachable.', { exact: true })).toBeVisible();
  if (shots) await settings.screenshot({ path: resolve(shots, 'settings-server.png') });
  await settings.close();
  popup = await openPopup();
  await expect.poll(() => popup('document.documentElement.dataset.theme')).toBe('dark');
  await expect
    .poll(() => popup("document.querySelector('#pre-profile-value')?.textContent"))
    .toBe('Orchid practice');
  await popup("document.querySelector('.pre-select').click()");
  await expect.poll(popupText).toContain('Your profiles');
  await popup("document.querySelector('[role=option][aria-selected=true]').click()");
  await expect
    .poll(() => popup("document.querySelector('#pre-profile-value')?.textContent"))
    .toBe('Orchid practice');
  console.log(
    'Native Settings opens from the disconnected popup, authenticates, and persists appearance.',
  );
  await click('Create session');
  const code = await readCode();
  await expect
    .poll(() =>
      popup(`(() => {
        const panel = document.querySelector('.v617-compact-launcher');
        const qr = panel.querySelector('.v617-qr > svg').getBoundingClientRect();
        const buttons = [...panel.querySelectorAll('.v617-direct-launch button')];
        return {
          compact: panel.getBoundingClientRect().height <= 450,
          qr: [qr.width, qr.height],
          equalActions: buttons.length === 2 &&
            buttons[0].getBoundingClientRect().width === buttons[1].getBoundingClientRect().width &&
            getComputedStyle(buttons[0]).backgroundColor === getComputedStyle(buttons[1]).backgroundColor,
        };
      })()`),
    )
    .toEqual({ compact: true, qr: [135, 135], equalActions: true });
  await toolbarShot('session-ready-before-viewer');
  await expect.poll(indicators).toEqual(stopped);
  await expect
    .poll(() =>
      popup<boolean>(
        `Boolean(document.querySelector('.v617-ready [aria-label="Copy session link"]:not(:disabled)'))`,
      ),
    )
    .toBe(true);
  await click('Session controls');
  await expect.poll(popupText).toContain('No continuous capture');
  await expect.poll(indicators).toEqual(stopped);
  const viewer = await pairManual(code);
  await expectFixtureIdle(meeting);
  assert.equal(await popup('document.querySelector("output") === null'), true);
  await click('Session actions');
  await expectPopupFits();
  await popup(
    `[...document.querySelectorAll('.b06-disclosure > summary')].find(summary => summary.querySelector('strong')?.textContent === 'Capture sources').click()`,
  );
  await popup(
    `const sources = [...document.querySelectorAll('input[name="b06-audio"]')]; if (!sources[1].checked) sources[1].click()`,
  );
  await expect.poll(popupText).toContain('Tab audio preferred');
  await authorize('Enable selected source');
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
  await expect.poll(() => sessions.size).toBe(0);
  assert.throws(() => sessions.authenticate(viewer.token), /UNAUTHENTICATED/);
  await expectPopupFits();
  await expect.poll(indicators).toEqual(stopped);
  await expectFixtureIdle(meeting);
  expect(speechCalls).toBe(callsAfterDisconnect);
  await expect.poll(popupText).toContain('Create session');
  console.log('Native Chrome passed copying, pause, worker restart, and connection loss cleanup.');

  pcm = await readFile(resolve(fixtures, 'sample-interview-question.wav'));
  for (const { href: meetingUrl, hostname } of meetingFixtures) {
    await meeting.goto(meetingUrl);
    await expectFixtureIdle(meeting);
    popup = await openPopup();
    await click('Create session');
    const liveCode = await readCode();
    const website = await context.newPage();
    await website.goto(`${viewerOrigin}/live`);
    await pairWebsite(website, liveCode);
    popup = await openPopup();
    // Companion pairing can precede the extension's status notification.
    // Wait for the actual connected surface on every supported meeting origin.
    await expect
      .poll(popupText, { timeout: 15000, message: 'Connected popup readiness: ' + hostname })
      .toContain('Session active');
    if (hostname === 'meet.google.com') {
      await expect.poll(popupText).toContain('Session active');
      await toolbarShot('active-capture-off-automatic');
      if (shots) {
        await expect
          .poll(() =>
            popup(`(() => {
              const end = document.querySelector('.b04-footer button').getBoundingClientRect();
              const feed = document.querySelector('.conversation-feed').getBoundingClientRect();
              return end.top >= 0 && end.bottom <= innerHeight && feed.height >= 88;
            })()`),
          )
          .toBe(true);
        await expect
          .poll(() =>
            popup(`(() => {
              const send = document.querySelector('.ask-composer button[type="submit"]');
              send.scrollIntoView({ block: 'nearest' });
              const r = send.getBoundingClientRect();
              return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === send;
            })()`),
          )
          .toBe(true);
        console.log('Acceptance native toolbar kept the feed, Send, and End Session reachable.');
        await toolbarShot('active-toolbar-actions-reachable');
        await click('Keyboard shortcuts');
        await expect.poll(popupText).toContain('Quick commands');
        await toolbarShot('quick-commands');
        await click('Close');
      }
    }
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
    try {
      await authorize('Audio · Off');
    } catch (error) {
      console.error('Authorization state on ' + hostname, await popupText());
      console.error(
        'Visible authorization controls',
        await popup(
          `[...document.querySelectorAll('button')].filter(button => button.getClientRects().length).map(button => ({label: button.getAttribute('aria-label') ?? button.textContent.trim(), disabled: button.disabled}))`,
        ),
      );
      throw error;
    }
    await expect.poll(indicators).toEqual(capturing);
    await expect.poll(popupText).toContain('Using tab audio and captions');
    await meeting.waitForTimeout(1250);
    await expect(website.getByRole('heading', { name: 'What is an old caption?' })).toHaveCount(0);
    const captionLine = meeting.locator('.live-transcription-subtitle__item:not([hidden])');
    if (meetingUrl === fixture) {
      await website.getByRole('button', { name: 'Transcript', exact: true }).click();
      await captionLine.evaluate((line) => {
        line.textContent = 'What is a';
      });
      const transcript = website.getByRole('region', { name: 'Transcript entries' });
      await expect(transcript).toContainText('Interim');
      await captionLine.evaluate((line) => {
        line.textContent = 'What is a process?';
      });
      await expect(transcript).toContainText('Question');
      await expect(transcript.getByRole('listitem')).toHaveCount(1);
      await website.getByRole('button', { name: 'Answers', exact: true }).click();
      popup = await openPopup();
      await click('Transcript');
      await expect.poll(popupText).toContain('Meeting captions');
      await expect.poll(popupText).toContain('What is a process?');
      await toolbarShot('transcript');
      if (shots) {
        const tray = await context.newPage();
        await tray.goto(`chrome-extension://${extensionId}/popup.html`);
        await tray.getByRole('button', { name: 'Transcript', exact: true }).click();
        const transcript = tray.getByRole('region', { name: 'Transcript entries' });
        await expect(transcript).toContainText('What is a process?');
        await expect
          .poll(() => transcript.evaluate((element) => element.clientHeight))
          .toBeGreaterThanOrEqual(30);
        await transcript.screenshot({ path: resolve(shots, 'phase5-popup-transcript.png') });
        await checkZoom(tray, 'unmocked-popup');
        await tray.close();
        popup = await openPopup();
      } else await click('Answers');
    } else {
      await captionLine.evaluate((line) => {
        line.textContent = 'What is a process?';
      });
    }
    await expect(website.getByRole('heading', { name: 'What is a process?' })).toBeVisible();
    await expect(
      website.getByText('Give a relevant example.', { exact: false }).first(),
    ).toBeVisible();
    await expect(website.getByText('What is a hidden caption?')).toHaveCount(0);
    assert.equal(speechCalls, beforeCaptions);
    await expectFixtureIdle(meeting);
    if (meetingUrl === fixture) {
      visionIssue = 'invalid-key';
      popup = await openPopup();
      await authorize('Video · Off');
      await expect(website.getByRole('button', { name: 'Video · unavailable' })).toBeVisible();
      await expect.poll(async () => (await indicators()).badge).toBe('ON');
      const speechBeforeRejection = speechCalls;
      await startFixtureAudio(meeting);
      await expect.poll(() => speechCalls).toBeGreaterThan(speechBeforeRejection);
      await stopFixtureAudio(meeting);
      popup = await openPopup();
      visionIssue = undefined;

      await authorize('Video · unavailable');
      await expect(website.getByRole('button', { name: 'Video · On' })).toBeVisible();
      popup = await openPopup();
      await expect.poll(popupText).not.toContain('After saving a provider change');
      const beforeScreenshot = visionCalls;
      await meeting.waitForTimeout(2000);
      assert.equal(
        visionCalls,
        beforeScreenshot,
        'live context must not answer an unspoken question',
      );
      await click('Analyze video frame');
      await expect(
        website.getByRole('heading', { name: 'What is pictured in the synthetic tab?' }),
      ).toBeVisible();
      await expect.poll(indicators).toEqual(capturing);
      await click('In-Tab Overlay');
      await expectToolbarPopupClosed();
      await expect(
        website.getByText('Live answers are displayed in the In-Tab Overlay.'),
      ).toBeVisible();
      await expect(
        website.getByRole('heading', { name: 'What is pictured in the synthetic tab?' }),
      ).toHaveCount(0);
      await expect
        .poll(() =>
          meeting.evaluate(() =>
            [...document.documentElement.children].some(
              (child) =>
                child instanceof HTMLElement &&
                child.style.getPropertyValue('z-index') === '2147483646' &&
                child.style.getPropertyValue('display') === 'block',
            ),
          ),
        )
        .toBe(true);
      await expect.poll(indicators).toEqual(capturing);
      popup = await openPopup();
      await expect.poll(popupText).toContain('What is pictured in the synthetic tab?');
      await toolbarShot('capture-on-completed-answer');
      await meeting.bringToFront();
      const overlay = await context.newCDPSession(meeting);
      try {
        await expect.poll(() => overlayBounds(meeting)).toMatchObject({ width: 360, height: 420 });
        const overlayDocument = await overlay.send('DOM.getDocument', { depth: -1, pierce: true });
        function findOverlaySection(node: InspectionNode): InspectionNode | undefined {
          if (node.nodeName === 'SECTION' && node.attributes?.includes('Shadow Mind Live Answers'))
            return node;
          return [...(node.children ?? []), ...(node.shadowRoots ?? [])]
            .map(findOverlaySection)
            .find(Boolean);
        }
        const section = findOverlaySection(overlayDocument.root);
        assert(section, 'Overlay section missing');
        const resolved = await overlay.send('DOM.resolveNode', { nodeId: section.nodeId });
        const appearance = await overlay.send('Runtime.callFunctionOn', {
          objectId: resolved.object.objectId!,
          functionDeclaration: `function () {
            const style = getComputedStyle(this);
            return { background: style.backgroundColor, opacity: style.opacity, blur: style.backdropFilter };
          }`,
          returnByValue: true,
        });
        expect(appearance.result.value).toEqual({
          background: 'rgba(20, 24, 33, 0.85)',
          opacity: '1',
          blur: 'blur(5px)',
        });
        await pageShot(meeting, 'overlay-default');
        const transcriptButton = await overlayButton(overlay, 'Transcript');
        await meeting.mouse.click(transcriptButton.x, transcriptButton.y);
        await expect
          .poll(async () => {
            const { root } = await overlay.send('DOM.getDocument', { depth: -1, pierce: true });
            return JSON.stringify(root).includes('Unknown speaker');
          })
          .toBe(true);
        if (shots)
          await meeting.screenshot({ path: resolve(shots, 'phase5-overlay-transcript.png') });
        const answersButton = await overlayButton(overlay, 'Answers');
        await meeting.mouse.click(answersButton.x, answersButton.y);
        // The real injected overlay exposes both feed controls and the same capture state.
        const feedNodes = await overlay.send('DOM.getDocument', { depth: -1, pierce: true });
        assert(JSON.stringify(feedNodes.root).includes('Answers'));
        assert(JSON.stringify(feedNodes.root).includes('Transcript'));
        const endOverlay = await overlayButton(overlay, 'End session');
        await meeting.mouse.click(endOverlay.x, endOverlay.y);
        await expect
          .poll(async () => {
            const { root } = await overlay.send('DOM.getDocument', { depth: -1, pierce: true });
            return JSON.stringify(root).includes('Confirm end session');
          })
          .toBe(true);
        const cancelOverlayEnd = await overlayButton(overlay, 'Cancel');
        await meeting.mouse.click(cancelOverlayEnd.x, cancelOverlayEnd.y);
        await expect.poll(indicators).toEqual(capturing);
        console.log('Native transcript synchronized between popup, overlay and companion.');
        const initial = await overlayBounds(meeting);
        assert(initial);
        await expect
          .poll(async () => {
            const { root } = await overlay.send('DOM.getDocument', { depth: -1, pierce: true });
            const text = JSON.stringify(root);
            return text.includes('Listening') && text.includes('Audio on') && text.includes('Video on');
          })
          .toBe(true);
        const move = await overlayButton(overlay, 'Move overlay');
        await overlay.send('DOM.focus', { nodeId: move.nodeId });
        await meeting.keyboard.press('ArrowLeft');
        await expect
          .poll(() => overlayBounds(meeting))
          .toMatchObject({
            x: initial.x - 16,
            withinViewport: true,
          });
        await meeting.keyboard.press('ArrowRight');
        await expect.poll(() => overlayBounds(meeting)).toMatchObject({ x: initial.x });
        await meeting.mouse.move(move.x, move.y);
        await meeting.mouse.down();
        await meeting.mouse.move(move.x - 100, move.y + 55, { steps: 8 });
        await meeting.mouse.up();
        await expect
          .poll(() => overlayBounds(meeting))
          .toMatchObject({
            x: initial.x - 100,
            y: initial.y + 55,
            withinViewport: true,
          });
        const resize = await overlayButton(overlay, 'Resize');
        await overlay.send('DOM.focus', { nodeId: resize.nodeId });
        await meeting.keyboard.press('ArrowDown');
        await expect
          .poll(() => overlayBounds(meeting))
          .toMatchObject({
            height: initial.height + 16,
            withinViewport: true,
          });
        await meeting.keyboard.press('ArrowUp');
        await expect.poll(() => overlayBounds(meeting)).toMatchObject({ height: initial.height });
        console.log('Native overlay responded to keyboard move and resize actions.');
        await meeting.mouse.move(resize.x, resize.y);
        await meeting.mouse.down();
        await meeting.mouse.move(resize.x + 95, resize.y + 45, { steps: 8 });
        await meeting.mouse.up();
        await expect
          .poll(() => overlayBounds(meeting))
          .toMatchObject({
            width: initial.width + 95,
            height: initial.height + 45,
            withinViewport: true,
          });
        await pageShot(meeting, 'overlay-resized');
        const minimize = await overlayButton(overlay, 'Minimize overlay');
        await meeting.mouse.click(minimize.x, minimize.y);
        await expect
          .poll(async () => (await overlayBounds(meeting))?.height)
          .toBeLessThan(initial.height);
        await expect.poll(indicators).toEqual(capturing);
        await pageShot(meeting, 'overlay-minimized');
        const expand = await overlayButton(overlay, 'Restore overlay');
        await meeting.mouse.click(expand.x, expand.y);
        const restored = await overlayBounds(meeting);
        assert(restored);
        const enlarge = await overlayButton(overlay, 'Expand overlay');
        await meeting.mouse.click(enlarge.x, enlarge.y);
        await expect.poll(() => overlayBounds(meeting)).toMatchObject({ withinViewport: true });
        const restoreSize = await overlayButton(overlay, 'Restore previous size');
        await meeting.mouse.click(restoreSize.x, restoreSize.y);
        await expect.poll(() => overlayBounds(meeting)).toMatchObject(restored);
        await expect.poll(indicators).toEqual(capturing);
        for (const size of [
          { width: 360, height: 480 },
          { width: 320, height: 230 },
          { width: 768, height: 600 },
        ]) {
          await meeting.setViewportSize(size);
          await expect.poll(() => overlayBounds(meeting)).toMatchObject({ withinViewport: true });
          await pageShot(meeting, `overlay-${size.width}x${size.height}`);
          console.log(`Acceptance overlay ${size.width}x${size.height} PASS`);
        }
        await meeting.setViewportSize({ width: 1280, height: 720 });
        if (shots) await meeting.screenshot({ path: resolve(shots, 'phase2-overlay.png') });

        popup = await openPopup();
        if (shots) {
          const sessionShot = await context.newPage();
          await sessionShot.goto(`chrome-extension://${extensionId}/popup.html`);
          await expect(
            sessionShot.getByText('What is pictured in the synthetic tab?'),
          ).toBeVisible();
          await sessionShot
            .locator('main')
            .screenshot({ path: resolve(shots, 'phase2-popup.png') });
          await sessionShot.close();
          popup = await openPopup();
        }
        await click('Pause session');
        await expect(website.getByText('Paused', { exact: true })).toBeVisible();
        await expect.poll(popupText).toContain('Session paused');
        await toolbarShot('paused');
        await expect.poll(indicators).toEqual(stopped);
        await expect.poll(browserTitle).toContain('Session paused');
        await expect.poll(popupText).toContain('What is pictured in the synthetic tab?');
        await authorize('Resume session');
        try {
          await expect(website.getByRole('button', { name: 'Audio · On' })).toBeVisible();
          await expect(website.getByRole('button', { name: 'Video · On' })).toBeVisible();
          await expect.poll(indicators).toEqual(capturing);
        } catch (error) {
          console.error(
            'Resume failure on ' + hostname,
            await popupText().catch((diagnosticError: unknown) => String(diagnosticError)),
          );
          console.error(
            'Companion session controls',
            await website.getByRole('region', { name: 'Session controls' }).innerText(),
          );
          console.error('Capture indicators', await indicators());
          throw error;
        }
        await website.getByRole('button', { name: 'Audio · On' }).click();
        await expect(website.getByRole('button', { name: 'Audio · off' })).toBeVisible();
        await expect(website.getByRole('button', { name: 'Video · On' })).toBeVisible();
        // Chrome's tab registry can report the combined request as stopped when one
        // track ends. Verify continued delivery of a changed frame from the other track.
        await expect.poll(async () => (await indicators()).badge).toBe('ON');
        const lastFrame = visualFrame;
        const priorVision = visionCalls;
        const priorSpeech = speechCalls;
        await meeting.evaluate(() => {
          const marker = document.createElement('p');
          marker.id = 'native-video-marker';
          marker.textContent = 'Synthetic video-only capture';
          marker.style.cssText =
            'position:absolute;top:180px;left:16px;width:550px;height:360px;color:white;' +
            'background:repeating-linear-gradient(130deg,#003575 0px,#003575 40px,#fff 40px,#fff 80px);';
          document.body.append(marker);
        });
        await startFixtureAudio(meeting);
        popup = await openPopup();
        await click('Analyze video frame');
        await expect.poll(() => visionCalls).toBeGreaterThan(priorVision);
        assert.notEqual(visualFrame, lastFrame);
        assert.equal(speechCalls, priorSpeech);
        await stopFixtureAudio(meeting);
        await meeting.locator('#native-video-marker').evaluate((marker) => marker.remove());
        await authorize('Audio · Off');
        await expect(website.getByRole('button', { name: 'Audio · On' })).toBeVisible();
        await expect(website.getByRole('button', { name: 'Video · On' })).toBeVisible();
        await meeting.bringToFront();
        const close = await overlayButton(overlay, 'Close overlay');
        await meeting.mouse.click(close.x, close.y);
        await expect.poll(() => overlayBounds(meeting)).toBeNull();
        await expect(
          website.getByRole('heading', { name: 'What is pictured in the synthetic tab?' }),
        ).toBeVisible();
        await expect.poll(indicators).toEqual(capturing);
        await expect.poll(browserTitle).toContain('Overlay closed · Capture active');
        if (shots) await website.screenshot({ path: resolve(shots, 'phase2-companion.png') });
        console.log(
          'Native overlay moved, resized, minimized, and closed with synchronized capture and resume.',
        );
      } finally {
        await overlay.detach();
      }
      await website.getByRole('button', { name: 'Video · On' }).click();
      await expect(website.getByRole('button', { name: 'Video · off' })).toBeVisible();
      await expect.poll(async () => (await indicators()).badge).toBe('ON');
    }
    await startFixtureAudio(meeting);
    await expect(website.getByRole('heading', { name: 'What is a cache?' })).toBeVisible({
      timeout: 10000,
    });
    if (meetingUrl === fixture) {
      await stopFixtureAudio(meeting);
    } else {
      await meeting.goto(new URL('/profile', meetingUrl).href);
      await expect.poll(indicators).toEqual(stopped);
    }
    website.once('dialog', (dialog) => void dialog.accept());
    await website.getByRole('button', { name: 'End Session' }).click();
    await expect.poll(indicators).toEqual(stopped);
    await expect.poll(() => sessions.size).toBe(0);
    await expect(website.getByLabel('Pairing code')).toBeVisible();
    await website.close();
    console.log(`Native Live Answers passed on ${hostname}: synchronized inputs and cleanup.`);
  }
  const themeSetup = await context.newPage();
  await themeSetup.goto(viewerOrigin);
  await themeSetup.evaluate(() => {
    localStorage.setItem(
      'shadow-mind.appearance',
      JSON.stringify({
        theme: 'light',
        answerSize: 'small',
      }),
    );
  });
  await themeSetup.close();
  await meeting.goto(genericFixture);
  await expectFixtureIdle(meeting);
  popup = await openPopup();
  await click('Create session');
  await readCode();
  const genericInvite = await popup<string>(
    `document.querySelector('input[aria-label="Session invitation URL"]').value`,
  );
  expect(genericInvite).toContain('#join=');
  await click('In-Tab Overlay');
  await expectToolbarPopupClosed();
  await expect.poll(() => overlayBounds(meeting)).not.toBeNull();
  popup = await openPopup();
  await expect
    .poll(() =>
      popup<boolean>(
        `Boolean(document.querySelector('button[aria-label="Audio · Off"]:not(:disabled)'))`,
      ),
    )
    .toBe(true);
  await authorize('Audio · Off');
  await expect.poll(indicators).toEqual(capturing);
  const speechBeforeOverlay = speechCalls;
  await startFixtureAudio(meeting);
  await expect.poll(() => speechCalls).toBeGreaterThan(speechBeforeOverlay);
  const companionOpened = context.waitForEvent('page');
  await click('Web Companion');
  const genericViewer = await companionOpened;
  await expect(genericViewer.getByRole('heading', { name: 'What is a cache?' })).toBeVisible();
  await expect(genericViewer.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(genericViewer.locator('html')).toHaveAttribute('data-answer-size', 'small');
  await expect.poll(indicators).toEqual(capturing);
  const secondViewer = await context.newPage();
  await secondViewer.goto(genericInvite);
  await expect(secondViewer.getByRole('heading', { name: 'What is a cache?' })).toBeVisible();
  genericViewer.once('dialog', (dialog) => void dialog.accept());
  await genericViewer.getByRole('button', { name: 'Leave session' }).click();
  await expect.poll(() => sessions.size).toBe(1);
  await expect(secondViewer.getByRole('heading', { name: 'What is a cache?' })).toBeVisible();
  await expect.poll(indicators).toEqual(capturing);
  popup = await openPopup();
  await popup(`chrome.runtime.sendMessage({target:'worker',command:{type:'end'}})`);
  await expect.poll(indicators).toEqual(stopped);
  await stopFixtureAudio(meeting);
  await expect.poll(() => sessions.size).toBe(0);
  await expect(secondViewer.getByText('Session ended.')).toBeVisible();
  await secondViewer.close();
  await genericViewer.close();
  console.log(
    'Native audio-only fallback passed on an approved synthetic origin without a caption adapter.',
  );

  await meeting.goto(genericFixture);
  popup = await openPopup();
  await click('Create session');
  const analysisCode = await readCode();
  const analysisViewer = await context.newPage();
  await analysisViewer.goto(viewerOrigin);
  await pairWebsite(analysisViewer, analysisCode);
  await expect(
    analysisViewer
      .getByRole('region', { name: 'Session controls' })
      .getByText('Context profile · Orchid practice'),
  ).toBeVisible();
  popup = await openPopup();
  // Ask consent is not an implicit on-demand analysis grant.
  await popup(
    `(() => { const checkbox = document.querySelector('.ask-composer input[type="checkbox"]'); if (!checkbox.checked) checkbox.click(); })()`,
  );
  await click('More input tools');
  await click('Attach screenshot');
  await expect.poll(popupText).toContain('Authorize on-demand analysis');
  await expect.poll(popupText).not.toContain('Attachments · 1/3');
  assert.equal(submitted.length, 0);
  await click('Cancel');
  await click('Analyze screenshot');
  await expect.poll(popupText).toContain('Authorize on-demand analysis');
  await toolbarShot('consent-analysis');
  await popup(
    `document.querySelector('section[aria-label="On-demand analysis authorization"] input[type="checkbox"]').click()`,
  );
  await expect.poll(popupText).not.toContain('Authorize on-demand analysis');
  await expect.poll(indicators).toEqual(stopped);
  visionIssue = 'invalid-key';
  await click('Analyze screenshot');
  await expect.poll(popupText).toContain('API key');
  assert.equal(submitted.length, 0);
  visionIssue = 'model-unavailable';
  await click('Analyze screenshot');
  await expect.poll(popupText).toContain('requires a vision-capable model');
  assert.equal(submitted.length, 0);
  visionIssue = undefined;
  await click('Analyze screenshot');
  await expect(
    analysisViewer.getByRole('article', { name: 'Analyze the screenshot' }),
  ).toContainText('Synthetic analysis.');
  await expect.poll(popupText).toContain('Synthetic analysis.');
  await expect.poll(indicators).toEqual(stopped);

  await click('Attach image');
  await expect.poll(popupText).toContain('Attachments · 1/3');
  await click('Attach image');
  await expect.poll(popupText).toContain('Attachments · 2/3');
  await click('Preview screenshot 1');
  await expect
    .poll(() =>
      popup<boolean>(`Boolean(document.querySelector('img[alt="Captured screenshot preview"]'))`),
    )
    .toBe(true);
  await toolbarShot('attachment-preview');
  await click('Close preview');
  await click('Remove screenshot 2');
  await expect.poll(popupText).toContain('Attachments · 1/3');
  await click('Attach image');
  await expect.poll(popupText).toContain('Attachments · 2/3');
  if (shots) {
    const trayPage = await context.newPage();
    await trayPage.goto(`chrome-extension://${extensionId}/popup.html`);
    const tray = trayPage.getByRole('region', { name: 'Screenshot attachments' });
    await expect(tray).toBeVisible();
    await tray.screenshot({ path: resolve(shots, 'phase3-attachments.png') });
    await trayPage.close();
    popup = await openPopup();
  }
  await click('Send for analysis');
  await expect(
    analysisViewer.getByRole('article', { name: 'Analyze the screenshots' }),
  ).toContainText('2 attachments');
  await expect.poll(popupText).not.toContain('Attachments ·');
  await meeting.bringToFront();
  const chosen = 'const row = 1;\n    return row;';
  await meeting.evaluate((value) => {
    const pre = document.createElement('pre');
    pre.textContent = value;
    document.body.append(pre);
    const range = document.createRange();
    range.setStart(pre.firstChild!, 0);
    range.setEnd(pre.firstChild!, value.length);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }, chosen);
  popup = await openPopup();
  await click('Analyze selected text');
  await expect(analysisViewer.getByText('Selected Text', { exact: true })).toBeVisible();
  const last = submitted.at(-1);
  assert(last && (JSON.parse(last.text) as { selection: string }).selection === chosen);
  assert.deepEqual(
    submitted.map(({ images }) => images),
    [1, 2, 0],
  );
  popup = await openPopup();
  const askText = 'How do OrchidCache connection retries work?';
  await expect.poll(popupText).toContain('Ask AI');
  await popup(`(() => {
    const composer = document.querySelector('.ask-composer');
    composer.querySelector('input[type="checkbox"]').click();
    const input = composer.querySelector('textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(askText)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  if (shots) {
    await popup(`(() => {
      const picker = document.querySelector('.ask-composer input[type="file"]');
      const files = new DataTransfer();
      files.items.add(new File(['Synthetic notes'], 'Synthetic-review-' + 'filename-'.repeat(8) + 'مراجعة.txt', { type: 'text/plain' }));
      picker.files = files.files;
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await expect.poll(popupText).toContain('Synthetic-review-');
    await toolbarShot('ask-file-attachment');
    answerGate = Promise.withResolvers<void>();
  }
  try {
    await click('Send');
    if (shots) {
      await expect.poll(popupText).toContain('Stop Generation');
      await toolbarShot('generating-answer');
    }
  } finally {
    answerGate?.resolve();
    answerGate = undefined;
  }
  await expect(analysisViewer.getByRole('article', { name: askText })).toContainText(
    'Synthetic Ask AI answer.',
  );
  const grounded = analysisViewer.getByRole('article', { name: askText });
  await expect(grounded.getByText('Context profile · Orchid practice')).toBeVisible();
  await grounded.getByText('Sources (1)', { exact: true }).click();
  await expect(grounded.getByText('S1 · orchid.md · Retry policy')).toBeVisible();
  if (shots) await grounded.screenshot({ path: resolve(shots, 'phase6-grounded-answer.png') });
  console.log('Native knowledge profile, document preview, and grounded source rendering passed.');
  // A reopened toolbar popup initially renders its loading/ready screen.
  // Require the connected control to mount before reading or changing it.
  const readAnswerMode = () =>
    popup<string | null>(
      `document.querySelector('select[aria-label="Answer mode"]')?.value ?? null`,
    );
  await expect.poll(readAnswerMode).toBe('automatic');
  await popup(`(() => {
    const select = document.querySelector('select[aria-label="Answer mode"]');
    select.value = 'on-demand';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await expect(analysisViewer.getByRole('combobox', { name: 'Answer mode' })).toHaveValue(
    'on-demand',
  );
  await expect.poll(readAnswerMode).toBe('on-demand');
  await toolbarShot('on-demand');
  await analysisViewer.getByRole('combobox', { name: 'Answer mode' }).selectOption('automatic');
  popup = await openPopup();
  await expect.poll(readAnswerMode).toBe('automatic');
  await toolbarShot('completed-answer');
  const beforeVoice = speechCalls;
  await popup(`(() => {
    const consent = document.querySelector('.ask-composer input[type="checkbox"]');
    if (!consent.checked) consent.click();
    const audio = new AudioContext();
    const destination = audio.createMediaStreamDestination();
    const oscillator = audio.createOscillator();
    oscillator.connect(destination);
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async () => {
        await audio.resume();
        oscillator.start();
        return destination.stream;
      },
    });
    window.releaseSyntheticQuestion = () => { oscillator.stop(); return audio.close(); };
    return true;
  })()`);
  await click('Record question');
  await expect.poll(popupText).toContain('Recording microphone');
  await delay(500);
  await click('Stop recording');
  await expect
    .poll(() => popup<string>("document.querySelector('.ask-composer textarea').value"))
    .toBe('What is a cache?');
  assert.equal(speechCalls, beforeVoice + 1);
  await popup('window.releaseSyntheticQuestion(); true');
  if (shots) {
    const composerPage = await context.newPage();
    await composerPage.goto(`chrome-extension://${extensionId}/popup.html`);
    const form = composerPage.getByRole('form', { name: 'Ask AI' });
    await expect(form.getByRole('textbox', { name: 'Ask AI' })).toHaveValue('What is a cache?');
    await form.screenshot({ path: resolve(shots, 'phase4-popup.png') });
    await composerPage.close();
  }

  await expect(analysisViewer.getByRole('article', { name: 'What is a cache?' })).toHaveCount(0);

  if (shots) await analysisViewer.screenshot({ path: resolve(shots, 'phase3-answer-feed.png') });
  await analysisViewer.getByText('Session options', { exact: true }).click();
  await analysisViewer.getByText('Appearance', { exact: true }).click();
  await analysisViewer.getByRole('combobox', { name: /^Theme/ }).selectOption('dark');
  await expect(analysisViewer.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(analysisViewer.getByText('Multiple Images · 2 attachments')).toBeVisible();
  if (shots)
    await analysisViewer.screenshot({ path: resolve(shots, 'phase3-answer-feed-dark.png') });
  popup = await openPopup();
  await click('In-Tab Overlay');
  await expectToolbarPopupClosed();
  await expect(
    analysisViewer.getByText('Live answers are displayed in the In-Tab Overlay.'),
  ).toBeVisible();
  const analysisOverlay = await context.newCDPSession(meeting);
  try {
    await expect
      .poll(async () => {
        const { root } = await analysisOverlay.send('DOM.getDocument', { depth: -1, pierce: true });
        return (
          JSON.stringify(root).includes('Selected Text') &&
          JSON.stringify(root).includes('Multiple Images')
        );
      })
      .toBe(true);
    const askNodes = await analysisOverlay.send('DOM.getDocument', { depth: -1, pierce: true });
    function findComposer(node: InspectionNode): InspectionNode | undefined {
      if (node.nodeName === 'DETAILS' && node.attributes?.includes('composer')) return node;
      return [...(node.children ?? []), ...(node.shadowRoots ?? [])]
        .map(findComposer)
        .find(Boolean);
    }
    const composer = findComposer(askNodes.root);
    assert(composer, 'Ask AI overlay composer missing');
    const resolved = await analysisOverlay.send('DOM.resolveNode', { nodeId: composer.nodeId });
    const result = await analysisOverlay.send('Runtime.callFunctionOn', {
      objectId: resolved.object.objectId!,
      functionDeclaration: `function () {
        this.open = true;
        const field = this.querySelector('textarea');
        this.querySelector('input[type="checkbox"]').click();
        field.value = 'Can you answer from the overlay?';
        field.dispatchEvent(new Event('input', { bubbles: true }));
        const send = [...this.querySelectorAll('button')].find((button) => button.textContent === 'Send');
        const enabled = !send.disabled;
        if (enabled) send.click();
        return enabled;
      }`,
      returnByValue: true,
    });
    assert.equal(result.result.value, true);
    await expect
      .poll(async () => {
        const { root } = await analysisOverlay.send('DOM.getDocument', { depth: -1, pierce: true });
        return JSON.stringify(root).includes('Can you answer from the overlay?');
      })
      .toBe(true);
    await expect
      .poll(async () => {
        const result = await analysisOverlay.send('Runtime.callFunctionOn', {
          objectId: resolved.object.objectId!,
          functionDeclaration: "function () { return this.querySelector('textarea').value; }",
          returnByValue: true,
        });
        return result.result.value;
      })
      .toBe('');
    await analysisOverlay.send('Runtime.callFunctionOn', {
      objectId: resolved.object.objectId!,
      functionDeclaration: `function () {
        const field = this.querySelector('textarea');
        field.value = 'Synthetic unsent overlay draft';
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }`,
    });
    popup = await openPopup();
    await click('Hide overlay');
    await expect.poll(() => overlayBounds(meeting)).toBeNull();
    await expect.poll(() => sessions.size).toBe(1);
    await click('In-Tab Overlay');
    await expectToolbarPopupClosed();
    await expect.poll(() => overlayBounds(meeting)).not.toBeNull();
    const restoredNodes = await analysisOverlay.send('DOM.getDocument', {
      depth: -1,
      pierce: true,
    });
    const restoredComposer = findComposer(restoredNodes.root);
    assert(restoredComposer, 'Restored Ask AI overlay composer missing');
    const restored = await analysisOverlay.send('DOM.resolveNode', {
      nodeId: restoredComposer.nodeId,
    });
    const restoredDraft = await analysisOverlay.send('Runtime.callFunctionOn', {
      objectId: restored.object.objectId!,
      functionDeclaration: "function () { return this.querySelector('textarea').value; }",
      returnByValue: true,
    });
    assert.equal(restoredDraft.result.value, 'Synthetic unsent overlay draft');
    if (shots) {
      await analysisOverlay.send('Runtime.callFunctionOn', {
        objectId: restored.object.objectId!,
        functionDeclaration: `function () {
          this.open = true;
          this.parentElement.querySelector('.session-tools').open = true;
        }`,
      });
      await pageShot(meeting, 'overlay-expanded-composer-and-controls');
    }
    if (shots) await meeting.screenshot({ path: resolve(shots, 'phase4-overlay.png') });
  } finally {
    await analysisOverlay.detach();
  }
  analysisViewer.once('dialog', (dialog) => void dialog.accept());
  await analysisViewer.getByRole('button', { name: 'End Session' }).click();
  await expect.poll(() => sessions.size).toBe(0);
  await analysisViewer.close();
  popup = await openPopup();
  // The approved disconnected/ended header places history in More actions.
  // Wait for the real menu action and page together, so a failed click cannot
  // leave an unhandled page-event rejection during browser cleanup.
  await click('More actions');
  const [history] = await Promise.all([context.waitForEvent('page'), click('Session history')]);
  await history.getByRole('searchbox', { name: 'Search sessions' }).fill(askText);
  const match = history.locator('li').filter({ hasText: askText });
  await match.getByRole('link').click();
  await expect(history.getByRole('heading', { name: askText, exact: true })).toBeVisible();
  await expect.poll(indicators).toEqual(stopped);
  if (shots)
    await history.screenshot({ path: resolve(shots, 'phase7-native-session.png'), fullPage: true });
  await history.close();
  console.log(
    'Native History retained a session, opened it with owner access, and kept capture stopped.',
  );
  console.log(
    'Native Ask AI passed in popup and overlay with a reviewed synthetic microphone transcription.',
  );
  console.log(
    'Native on-demand analysis passed with video off, including screenshot previews, queue removal, ordered batches, and selected code.',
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
  await click('Create session');
  await pairWebsite(expiryPage, await readCode());
  popup = await openPopup();
  await authorize('Audio · Off');
  await expect.poll(indicators).toEqual(capturing);
  await startFixtureAudio(meeting);
  await expect(expiryPage.getByRole('heading', { name: 'What is a cache?' })).toBeVisible();
  timeOffset = LIMITS.sessionTtlMs + 1000;
  await expect(expiryPage.getByRole('alert')).toContainText('Session expired');
  await expect(expiryPage.getByRole('region', { name: 'Live answers' })).toHaveCount(0);
  await expect.poll(indicators).toEqual(stopped);
  await stopFixtureAudio(meeting);
  await expect.poll(() => sessions.size).toBe(0);
  popup = await openPopup();
  await expect.poll(popupText).toContain('Session expired');
  await toolbarShot('expired');
  await expect.poll(browserTitle).toContain('Session expired');
  await expect.poll(indicators).toEqual(stopped);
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
    const keyField = beforeRestart.getByLabel('GroqCloud API key', { exact: true });
    await expect(keyField).toHaveAttribute('type', 'password');
    await beforeRestart.getByRole('button', { name: 'Show GroqCloud API key' }).click();
    await expect(keyField).toHaveAttribute('type', 'text');
    await beforeRestart.getByRole('button', { name: 'Hide GroqCloud API key' }).click();
    await expect(keyField).toHaveAttribute('type', 'password');
    await beforeRestart.getByLabel('AI model ID').fill('invalid model');
    await expect(beforeRestart.getByRole('button', { name: 'Save Configuration' })).toBeDisabled();
    await expect(
      beforeRestart.getByText('Enter a supported model ID without spaces.', { exact: true }),
    ).toBeVisible();
    await beforeRestart.getByLabel('AI model ID').fill('fixture-model');
    await beforeRestart.getByRole('button', { name: 'Test Connection' }).click();
    await expect(
      beforeRestart.getByText('Connection test passed.', { exact: false }),
    ).toBeVisible();
    await expect(beforeRestart.getByLabel('GroqCloud API key', { exact: true })).toHaveValue(
      'synthetic-native-key',
    );
    await beforeRestart.getByRole('button', { name: 'Save Configuration' }).click();
    await expect(
      beforeRestart.getByText('Configuration verified and saved for new sessions.'),
    ).toBeVisible();
    await expect(beforeRestart.getByRole('button', { name: 'Save Configuration' })).toBeFocused();
    await context.close();

    context = await openBrowser();
    await routeFixtures(context);
    const reopenedMeeting = await context.newPage();
    await reopenedMeeting.goto(fixture);
    await expectFixtureIdle(reopenedMeeting);
    await reopenedMeeting.close();
    const afterRestart = await context.newPage();
    await afterRestart.goto(optionsUrl);
    const restartedSettingsNav = afterRestart.getByRole('navigation', {
      name: 'Settings categories',
    });
    await restartedSettingsNav.getByRole('link', { name: 'Appearance' }).click();
    await expect(afterRestart.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(
      afterRestart.getByRole('button', { name: 'large answer font size', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    if (shots)
      await afterRestart.screenshot({
        path: resolve(shots, 'phase2-settings.png'),
        fullPage: true,
      });
    await afterRestart
      .getByRole('button', { name: 'Restore appearance defaults', exact: true })
      .click();
    await afterRestart
      .getByRole('dialog', { name: 'Restore appearance defaults' })
      .getByRole('button', { name: 'Restore defaults', exact: true })
      .click();
    await expect(afterRestart.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(
      afterRestart.getByRole('button', { name: 'medium answer font size', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await restartedSettingsNav.getByRole('link', { name: 'AI configuration' }).click();
    await afterRestart.getByLabel('Backend admin token').fill(settingsAdmin);
    await afterRestart.getByRole('button', { name: 'Unlock settings' }).click();
    await expect(afterRestart.getByText('Key saved securely on the backend')).toBeVisible();
    await expect(afterRestart.getByLabel('AI model ID')).toHaveValue('fixture-model');
    await expect(afterRestart.getByLabel('GroqCloud API key', { exact: true })).toHaveValue('');
    await afterRestart.getByText('Configuration management', { exact: true }).click();
    afterRestart.once('dialog', (dialog) => void dialog.accept());
    await afterRestart
      .getByRole('button', { name: 'Remove all saved credentials', exact: true })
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

  // Drive the packaged UI at constrained sizes while the real popup tests exercise capture.
  const compactPopup = await context.newPage();
  const now = Date.now();
  const pairedStatus: SessionStatus = {
    phase: 'ready',
    capture: 'paused',
    pairingCode: null,
    pairingExpiresAt: null,
    expiresAt: now + 60_000,
    viewerPaired: true,
    viewerMode: 'live',
    tabId: 1,
    mediaEnabled: true,
    session: 'layout-session',
    vision: 'ready',
    visionGrant: 'layout-fixture',
    notice: '',
  };
  await compactPopup.addInitScript((status) => {
    const sendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = ((message: { target?: string; command?: { type?: string } }) => {
      if (message.target !== 'worker') return sendMessage(message);
      const meeting = {
        url: 'https://meet.google.com/abc-defg-hij',
        tabId: 1,
        documentId: 'fixture',
      };
      if (message.command?.type === 'end') return new Promise(() => {});
      if (message.command?.type === 'preview-image')
        return Promise.resolve({
          ok: true,
          status,
          preview: { id: 'layout-fixture', url: '/logo.svg' },
        });
      return Promise.resolve({ ok: true, status, meeting, captionsAvailable: true });
    }) as typeof chrome.runtime.sendMessage;
  }, pairedStatus);
  await compactPopup.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await compactPopup.setViewportSize({ width: 320, height: 230 });
  await compactPopup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(
    compactPopup.getByRole('button', { name: 'Answer view', exact: true }),
  ).toBeVisible();
  await expect(compactPopup.locator('html')).toHaveCSS('color-scheme', 'dark');
  // The production share surface must not fabricate a usable invitation.
  await compactPopup.setViewportSize({ width: 420, height: 598 });
  await compactPopup.getByRole('button', { name: 'Share session', exact: true }).click();
  const shareDialog = compactPopup.getByRole('dialog', { name: 'Share session' });
  await expect(shareDialog).toBeVisible();
  await expect(shareDialog.getByRole('button', { name: 'Copy session link' })).toBeDisabled();
  await expect(shareDialog.getByLabel('QR code unavailable')).toBeVisible();
  await pageShot(compactPopup, 'v617-production-share-unavailable');
  await compactPopup.keyboard.press('Escape');
  await expect(shareDialog).toBeHidden();
  await compactPopup.getByRole('button', { name: 'Session options' }).click();
  await compactPopup.getByRole('button', { name: 'Session link & QR' }).click();
  await expect(compactPopup.getByRole('heading', { name: 'Open session' })).toBeVisible();
  await expect(compactPopup.getByRole('button', { name: 'Copy session link' })).toBeDisabled();
  await pageShot(compactPopup, 'v617-production-session-ready');
  await compactPopup.getByRole('button', { name: 'Session controls' }).click();
  await expect(
    compactPopup.getByRole('button', { name: 'Answer view', exact: true }),
  ).toBeVisible();
  await compactPopup.setViewportSize({ width: 320, height: 230 });
  await compactPopup.evaluate(() => {
    const settings = new BroadcastChannel('shadow-mind-settings');
    settings.postMessage({
      configuration: 'disabled',
      settingsEnabled: true,
      language: false,
      captions: false,
      audio: false,
      vision: false,
    });
    settings.close();
  });
  const providerSetup = compactPopup.getByRole('button', { name: 'Open AI Configuration' });
  await expect(providerSetup).toBeVisible();
  await expect(compactPopup.getByRole('form', { name: 'Ask AI' })).toBeVisible();
  const captureControls = compactPopup.getByRole('group', { name: 'Capture sources' });
  await expect(captureControls).toBeVisible();
  await expect(captureControls.getByRole('button', { name: 'Analyze screenshot' })).toBeEnabled();
  await expect(compactPopup.getByRole('button', { name: 'Analyze video frame' })).toBeEnabled();
  await compactPopup.getByRole('button', { name: 'Transcript', exact: true }).click();
  await expect(compactPopup.getByRole('region', { name: 'Transcript entries' })).toBeVisible();
  await compactPopup.getByRole('button', { name: 'Answers', exact: true }).click();
  await expect(compactPopup.getByRole('region', { name: 'Live answers' })).toBeVisible();
  const publishLayoutAnswers = (count: number) =>
    compactPopup.evaluate(
      ({ session, count }) => {
        const feed = new BroadcastChannel('shadow-mind-answers');
        const live = {
          revision: count,
          armed: true,
          notice: null,
          cards: Array.from({ length: count }, (_, position) => {
            const index = position - (count - 8);
            return {
              id: 'layout-answer-' + index,
              question: 'Synthetic question ' + index,
              text: 'Synthetic answer for responsive scrolling. '.repeat(40),
              status: 'completed',
              source: 'ask',
              createdAt: Date.now() - index * 1000,
            };
          }),
        };
        feed.postMessage({ session, live });
        feed.postMessage({
          session: 'previous-session',
          live: {
            ...live,
            cards: [{ ...live.cards[0], question: 'Unrelated session answer' }],
          },
        });
        feed.close();
      },
      { session: pairedStatus.session, count },
    );
  await publishLayoutAnswers(8);
  await expect(compactPopup.getByText('Synthetic question 0', { exact: true })).toBeVisible();
  await expect(compactPopup.getByText('Unrelated session answer')).toHaveCount(0);
  const answerViewport = compactPopup.getByRole('region', { name: 'Live answers' });
  await expect
    .poll(() => answerViewport.evaluate((element) => element.scrollHeight > element.clientHeight))
    .toBe(true);
  // Batch 05 displays newest answers first. Read older content, then return to the top.
  await answerViewport.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect
    .poll(() => answerViewport.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(32);
  await expect(compactPopup.getByRole('button', { name: 'Jump to latest' })).toHaveCount(0);
  await publishLayoutAnswers(9);
  await expect(compactPopup.getByText('Synthetic question -1', { exact: true })).toBeAttached();
  await expect(compactPopup.getByRole('button', { name: 'Jump to latest' })).toBeVisible();
  await compactPopup.getByRole('button', { name: 'Jump to latest' }).click();
  await expect.poll(() => answerViewport.evaluate((element) => element.scrollTop)).toBeLessThan(12);
  await compactPopup.getByRole('button', { name: 'More actions' }).click();
  await compactPopup.getByRole('button', { name: 'Quick commands' }).click();
  await expect(compactPopup.getByRole('dialog', { name: 'Quick commands' })).toBeVisible();
  await pageShot(compactPopup, 'fixture-popup-quick-commands');
  await compactPopup.keyboard.press('Escape');
  await expect(compactPopup.getByRole('dialog', { name: 'Quick commands' })).toHaveCount(0);
  await expect(compactPopup.getByRole('button', { name: 'More actions' })).toBeFocused();
  for (const width of [320, 360, 380, 420, 440]) {
    await compactPopup.setViewportSize({ width, height: 598 });
    await expectNoHorizontalOverflow(compactPopup);
    await compactPopup.locator('main').evaluate((element) => {
      element.scrollTop = 0;
    });
    await expect(
      compactPopup.getByRole('button', { name: 'End session', exact: true }),
    ).toBeInViewport({ ratio: 1 });
    await expect(compactPopup.getByRole('form', { name: 'Ask AI' })).toBeInViewport();
    await expect(providerSetup).toBeInViewport({ ratio: 1 });
    await expect(answerViewport).toBeInViewport();
    await expect(compactPopup.getByRole('button', { name: 'Session options' })).toBeInViewport({
      ratio: 1,
    });
    await expect(compactPopup.getByRole('combobox', { name: 'Answer mode' })).toBeInViewport({
      ratio: 1,
    });
    await expect(compactPopup.getByRole('button', { name: 'Send', exact: true })).toBeInViewport({
      ratio: 1,
    });
    await expect
      .poll(() => answerViewport.evaluate((element) => element.clientHeight))
      .toBeGreaterThanOrEqual(40);
    console.log(`Acceptance fixture popup ${width}x598 PASS`);
    for (const height of [230, 320, 480]) {
      await compactPopup.setViewportSize({ width, height });
      await expectNoHorizontalOverflow(compactPopup);
      for (const name of ['Send', 'End session']) {
        const action = compactPopup.getByRole('button', { name, exact: true });
        await action.scrollIntoViewIfNeeded();
        await expect(action).toBeInViewport({ ratio: 1 });
      }
      console.log(`Acceptance fixture popup ${width}x${height} PASS`);
    }
  }
  const existingSettings = await context.newPage();
  await existingSettings.goto(`chrome-extension://${extensionId}/options.html#about`);
  await expect(existingSettings.getByRole('heading', { name: 'Troubleshooting' })).toBeVisible();
  const aiConfigurationOpening = context.waitForEvent('page');
  await providerSetup.click();
  const aiConfiguration = await aiConfigurationOpening;
  await aiConfiguration.waitForURL(`chrome-extension://${extensionId}/options.html#ai`);
  await expect(aiConfiguration.getByRole('heading', { name: 'AI Configuration' })).toBeVisible();
  await aiConfiguration.close();
  await existingSettings.close();
  console.log(
    'Native provider recovery opened AI Configuration with Server and About already open.',
  );
  const popupStates = [
    {
      status: {
        phase: 'ready',
        viewerMode: undefined,
        viewerPaired: false,
        pairingCode: '012345',
        pairingExpiresAt: now + 60_000,
        vision: 'off',
        capture: 'idle',
      },
      text: 'No continuous capture',
    },
    {
      status: {
        phase: 'ready',
        viewerMode: undefined,
        viewerPaired: false,
        vision: 'off',
        capture: 'idle',
      },
      text: 'No continuous capture',
    },
    { status: { phase: 'connecting' }, text: 'Creating session…' },
    { status: { phase: 'ending' }, text: 'Ending session…' },
    {
      status: { capture: 'active', inputSince: now, source: 'captions' },
      text: 'Using visible captions',
    },
    {
      status: { providerIssue: 'invalid-key', notice: 'The provider rejected the API key.' },
      text: 'The provider rejected the API key.',
    },
  ] satisfies { status: Partial<SessionStatus>; text: string }[];
  for (const { status, text } of [...popupStates, { status: {}, text: 'Web Companion' }]) {
    await compactPopup.evaluate(
      (state) => {
        const updates = new BroadcastChannel('shadow-mind-session');
        updates.postMessage(state);
        updates.close();
      },
      { ...pairedStatus, ...status },
    );
    await expect(compactPopup.getByText(text, { exact: true }).first()).toBeVisible();
    await expectNoHorizontalOverflow(compactPopup);
  }
  await compactPopup.getByRole('button', { name: 'Session options' }).click();
  const options = compactPopup.getByRole('region', { name: 'Session actions' });
  await expect(options.getByRole('heading', { name: 'Session options' })).toBeVisible();
  await options.getByText('Additional context', { exact: true }).click();
  await expect(options.getByLabel('Role and résumé context')).toBeVisible();
  await expect(options.getByRole('combobox', { name: 'Context profile' })).toBeVisible();
  await options.getByLabel('Role and résumé context').fill('Temporary synthetic context');
  await expect(options.getByRole('button', { name: 'Apply context' })).toBeEnabled();
  await options.getByRole('button', { name: 'Discard changes' }).last().click();
  await expect(options.getByLabel('Role and résumé context')).toHaveValue('');
  await options.getByText('Input permissions', { exact: true }).click();
  await expect(options.getByText('Ask AI input', { exact: true })).toBeVisible();
  await expect(options.getByText('On-demand analysis', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(compactPopup);
  await options.getByRole('button', { name: 'Back to session' }).click();
  await compactPopup.getByRole('button', { name: 'Analyze video frame' }).click();
  await expectNoHorizontalOverflow(compactPopup);
  if (shots) {
    await compactPopup.setViewportSize({ width: 420, height: 598 });
    await compactPopup.evaluate(() => window.scrollTo(0, 0));
    await expect(providerSetup).toBeInViewport({ ratio: 1 });
    await compactPopup.screenshot({ path: resolve(shots, 'phase9-popup-420.png') });
  }
  // Restore configured readiness before exercising terminal lifecycle recovery.
  // A disabled AI capability must not allow a new session.
  await compactPopup.evaluate(() => {
    const settings = new BroadcastChannel('shadow-mind-settings');
    settings.postMessage({
      configuration: 'configured',
      settingsEnabled: true,
      language: true,
      captions: true,
      audio: true,
      vision: true,
    });
    settings.close();
  });
  // A terminal session update must unlock Create session even if the old reply never arrives.
  await compactPopup.getByRole('button', { name: 'End session', exact: true }).click();
  await compactPopup
    .getByRole('dialog', { name: 'End session for everyone?' })
    .getByRole('button', { name: 'End session', exact: true })
    .click();
  await compactPopup.evaluate(() => {
    const updates = new BroadcastChannel('shadow-mind-session');
    updates.postMessage({
      phase: 'idle',
      outcome: 'ended',
      capture: 'idle',
      pairingCode: null,
      pairingExpiresAt: null,
      viewerPaired: false,
      expiresAt: null,
      tabId: null,
      mediaEnabled: true,
      notice: 'Session ended.',
    });
    updates.close();
  });
  await expect(compactPopup.getByRole('heading', { name: 'Session ended' })).toBeVisible();
  await pageShot(compactPopup, 'fixture-popup-ended');
  await expect(compactPopup.getByRole('button', { name: 'Create session' })).toBeEnabled();
  await compactPopup.getByRole('button', { name: 'Create session' }).click();
  await expect(
    compactPopup.getByRole('button', { name: 'Answer view', exact: true }),
  ).toBeVisible();
  await compactPopup.close();
  console.log('Packaged popup recovered from a terminal update with a pending end reply.');
  console.log('Packaged popup reflowed at 320–440 CSS pixels with dark-only styling.');
  await app.close();
  app = undefined;
  const unavailablePopup = await context.newPage();
  await unavailablePopup.goto(`chrome-extension://${extensionId}/popup.html`);
  const retry = unavailablePopup.getByRole('button', { name: 'Retry connection' });
  await expect(unavailablePopup.getByRole('heading', { name: 'Server unavailable' })).toBeVisible();
  await expect(unavailablePopup.getByRole('button', { name: 'Create session' })).toHaveCount(0);
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect(unavailablePopup.getByRole('heading', { name: 'Server unavailable' })).toBeVisible();
  await unavailablePopup.reload();
  await expect(unavailablePopup.getByRole('heading', { name: 'Server unavailable' })).toBeVisible();
  await expect(retry).toBeEnabled();
  await expect(
    unavailablePopup.getByRole('button', { name: 'Settings', exact: true }),
  ).toBeEnabled();
  await expect(
    unavailablePopup.getByRole('button', { name: 'Troubleshooting', exact: true }),
  ).toBeEnabled();
  await pageShot(unavailablePopup, 'popup-tab-connection-failed');
  console.log('Packaged popup recovered from an unavailable backend.');
} finally {
  process.off('disconnect', stopBrowser);
  await context.close();
  await app?.close();
  await rm(settingsDirectory, { recursive: true, force: true });
  await rm(profileDirectory, { recursive: true, force: true });
  if (process.connected) process.disconnect?.();
}
