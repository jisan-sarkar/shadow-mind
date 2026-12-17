import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { log } from 'node:console';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { chromium, expect } from '@playwright/test';

const reference = await readFile('tests/native/fixtures/v617-approved-html.txt', 'utf8');
assert.equal(
  createHash('sha256').update(reference).digest('hex'),
  '5a132da1fc6c8c5d9945f0da9bf15c7a14ac8b7fd65d7b8a9a0fa81b2d79f72d',
  'The frozen reference must not be edited',
);
const styles = reference.match(/<style>([\s\S]*?)<\/style>/)?.[1];
assert(styles, 'Missing reference stylesheet');
const port = 4178;
const fixture = `http://127.0.0.1:${port}/tests/fixtures/session-ready.html`;
const shots = process.env.SHADOW_MIND_UI_SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const vite = spawn(
  process.execPath,
  [
    resolve('apps/extension/node_modules/vite/bin/vite.js'),
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--strictPort',
  ],
  { cwd: resolve('apps/extension'), stdio: 'inherit' },
);

const results = [];
const failures = [];
const pageErrors = [];
const invitationUrl = 'https://example.invalid/join/ui-fixture';
const states = [
  ['ready', 'session-ready'],
  ['creating', 'connecting'],
  ['failed', 'session-failed'],
  ['disconnected', 'reconnect'],
  ['reconnecting', 'pair-reconnecting'],
  ['ready-details', 'session-ready'],
  ['creating-details', 'connecting'],
  ['failed-details', 'session-failed'],
  ['disconnected-details', 'reconnect'],
  ['reconnecting-details', 'pair-reconnecting'],
  ['qr-hidden', 'session-ready'],
  ['full-link', 'session-ready'],
  ['share-dialog', 'session-ready'],
  ['share-dialog-hidden', 'session-ready'],
  ['share-dialog-link', 'session-ready'],
  ['end-confirm', 'session-ready'],
  ['ending', 'ending'],
  ['ended', 'ended'],
];
const selectors = [
  ['.popup-frame', '.v617-session'],
  ['.batch03-header', '.pre-header'],
  ['.brand-mark', '.pre-brand-mark'],
  ['.brand-name', '.pre-brand strong'],
  ['.batch02-status', '.pre-status'],
  ['.batch02-details', '.pre-details'],
  ['.batch03-content', '.v617-session-content'],
  ['.idle-copy h2', '.pre-heading h2'],
  ['.idle-copy p', '.pre-heading p'],
  ['.batch03-loading', '.v617-session-loading'],
  ['.batch03-loading h2', '.v617-session-loading h2'],
  ['.batch03-loading p', '.v617-session-loading p'],
  ['.batch02-spinner', '.pre-spinner'],
  ['.batch02-progress', '.pre-progress'],
  ['.batch02-actions .primary', '.pre-actions .primary'],
  ['.batch02-actions .batch02-secondary', '.pre-actions .pre-secondary'],
  ['.batch03-note', '.v617-reconnect-note'],
  ['.s16-heading h2', '.v617-ready h2'],
  ['.s16-actions', '.v617-launch-actions'],
  ['#s16Overlay', '.v617-launch-actions .primary'],
  ['#s16Web', '.v617-launch-actions button:nth-child(2)'],
  ['#s16Continue', '.v617-continue'],
  ['.s16-join', '.v617-ready .v617-share'],
  ['.s16-join-head', '.v617-share-head'],
  ['.s16-qr-row', '.v617-qr-row'],
  ['.s16-qr > svg', '.v617-qr > svg'],
  ['.s16-join-copy', '.v617-join-copy'],
  ['.s17-copy-button', '.v617-copy-button'],
  ['.s17-full-link summary', '.v617-full-link summary'],
  ['.s17-local-note', '.v617-local-note'],
  ['.batch03-footer', '.v617-session-footer'],
  ['.batch03-footer button', '.v617-session-footer button'],
];
const terminalSelectors = [
  ['.popup-frame', '.v617-session'],
  ['.popup-header', '.v617-lifecycle-header'],
  ['.brand-mark', '.pre-brand-mark'],
  ['.brand-name', '.pre-brand strong'],
  ['.header-status', '.v617-lifecycle-status'],
  ['.idle-content', '.v617-terminal-content'],
  ['.idle-content h2', '.v617-terminal-content h2'],
  ['.idle-content .section-copy', '.v617-terminal-content p'],
  ['.profile-field', '.v617-ended-profile'],
  ['.profile-select-wrap', '.v617-ended-select'],
  ['.profile-select-wrap select', '.v617-ended-select select'],
  ['.profile-helper', '.v617-ended-profile .pre-helper'],
  ['.idle-content > .primary', '.v617-terminal-content > .primary'],
  ['.link-button', '.v617-terminal-companion'],
];
const dialogSelectors = [
  ['.s17-dialog-head', '.v617-dialog-head'],
  ['.s17-dialog-head h2', '.v617-dialog-head h2'],
  ['.s16-join-head', '.v617-share-head'],
  ['.s16-qr-row', '.v617-qr-row'],
  ['.s16-qr > svg', '.v617-qr > svg'],
  ['.s16-join-copy', '.v617-join-copy'],
  ['.s17-copy-button', '.v617-copy-button'],
  ['.s17-full-link summary', '.v617-full-link summary'],
  ['.s17-local-note', '.v617-local-note'],
];
const keys = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'color',
  'backgroundColor',
  'borderColor',
  'borderWidth',
  'borderRadius',
  'scrollbarWidth',
  'padding',
  'margin',
  'gap',
  'width',
  'height',
];
async function inspect(locator, root) {
  if (!(await locator.count()) || !(await locator.first().isVisible())) return null;
  const origin = await root.boundingBox();
  const rect = await locator.first().boundingBox();
  const properties = await locator.first().evaluate((element, keys) => {
    const style = element.ownerDocument.defaultView.getComputedStyle(element);
    return Object.fromEntries(keys.map((key) => [key, style[key]]));
  }, keys);
  return {
    bounds: [rect.x - origin.x, rect.y - origin.y, rect.width, rect.height],
    properties,
  };
}

let browser;
try {
  await expect
    .poll(
      async () => {
        if (vite.exitCode !== null) throw new Error('UI fixture server exited');
        return globalThis
          .fetch(fixture)
          .then((response) => response.ok)
          .catch(() => false);
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  browser = await chromium.launch({ args: ['--disable-gpu', '--disable-skia-runtime-opts'] });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    locale: 'en-US',
    timezoneId: 'UTC',
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const original = await context.newPage();
  const approved = await context.newPage();
  const actual = await context.newPage();
  const captured = await context.newPage();
  for (const page of [original, approved, actual, captured])
    page.on('pageerror', (error) => pageErrors.push(error.message));
  await original.setContent(reference);
  // Equal fixture payloads: no real invitation, no joining or media access.
  await original.evaluate((url) => {
    globalThis.s16URL = () => url;
  }, invitationUrl);
  await actual.goto(fixture);
  const control = actual.locator('section[aria-label="Fixture controls"]');
  const popup = actual.locator('.v617-session');
  await expect(popup.getByRole('heading', { name: 'Session ready', exact: true })).toBeVisible();

  // The desktop preview has a 420px frame but does not trigger the compact
  // media query. Also exercise the actual toolbar-width terminal popup.
  for (const [width, viewportWidth, terminalOnly] of [
    [420, 1440, false],
    [320, 344, false],
    [420, 444, true],
  ]) {
    const viewport = { width: viewportWidth, height: 1000 };
    for (const page of [original, approved]) await page.setViewportSize(viewport);
    for (const page of [actual, captured])
      await page.setViewportSize(terminalOnly ? { width, height: 1000 } : viewport);
    for (const [state, referenceState] of states) {
      if (terminalOnly && state !== 'ended') continue;
      await actual.reload();
      await actual.evaluate((value) => {
        globalThis.document.body.style.width = value + 'px';
      }, width);
      const fixtureState = {
        'session-ready': 'ready',
        connecting: 'creating',
        'session-failed': 'failed',
        reconnect: 'disconnected',
        'pair-reconnecting': 'reconnecting',
        ending: 'ending',
        ended: 'ended',
      }[referenceState];
      await control.getByRole('button', { name: fixtureState, exact: true }).click();
      await original.evaluate((value) => {
        globalThis.document.querySelector('#s17ShareDialog')?.close();
        globalThis.closeModal();
        globalThis.previewPopupState(value);
      }, referenceState);

      let refSelector = '.popup-frame';
      let actualSelector = '.v617-session';
      let mappings = state === 'ending' || state === 'ended' ? terminalSelectors : selectors;
      if (state.endsWith('-details')) {
        await popup.locator('.pre-status').click();
        await original.evaluate(() => globalThis.batch02Toggle('Details'));
      } else if (state === 'ready-menu') {
        await popup.getByRole('button', { name: 'More actions' }).click();
        await original.evaluate(() => globalThis.batch02Toggle('Menu'));
      } else if (state === 'qr-hidden') {
        await popup.getByRole('button', { name: 'Hide QR code' }).click();
        await original.evaluate(() => globalThis.s16ToggleQR());
      } else if (state === 'full-link') {
        await popup.getByText('Show full link', { exact: true }).click();
        await original.locator('.s17-full-link').evaluate((element) => {
          element.open = true;
        });
      } else if (state.startsWith('share-dialog')) {
        await control.getByRole('button', { name: 'Show share dialog' }).click();
        await original.evaluate(() => globalThis.s17OpenShare());
        refSelector = '#s17ShareDialog';
        actualSelector = '.v617-share-dialog';
        mappings = dialogSelectors;
        if (state.endsWith('-hidden')) {
          await actual
            .locator(actualSelector)
            .getByRole('button', { name: 'Hide QR code' })
            .click();
          await original.evaluate(() => globalThis.s16ToggleQR());
        } else if (state.endsWith('-link')) {
          await actual.locator(actualSelector).getByText('Show full link', { exact: true }).click();
          await original.locator(refSelector + ' .s17-full-link').evaluate((element) => {
            element.open = true;
          });
        }
      } else if (state === 'end-confirm') {
        await popup.getByRole('button', { name: 'End session', exact: true }).click();
        await original.evaluate(() => globalThis.endSession());
        refSelector = '#modal .modal';
        actualSelector = '.v617-end-panel';
        mappings = [
          ['h2', 'h2'],
          ['p', 'p'],
          ['.modal-actions', '.v617-end-actions'],
          ['.modal-actions .primary', '.v617-end-actions .primary'],
        ];
      }

      await control.evaluate((element) => {
        element.hidden = true;
      });
      for (const page of [original, actual]) {
        await page.mouse.move(viewport.width - 1, viewport.height - 1);
        await page.evaluate(() => {
          globalThis.document.activeElement?.blur();
          globalThis.scrollTo(0, 0);
        });
      }
      const sourceFrame = original.locator(refSelector);
      const liveFrame = actual.locator(actualSelector);
      const referenceMarkup = await sourceFrame.evaluate((element) =>
        element.matches('.modal') ? element.parentElement.outerHTML : element.outerHTML,
      );
      const candidate = await actual.evaluate(
        (selector) => ({
          html: (() => {
            const element = globalThis.document.querySelector(selector);
            return element.matches('.v617-end-panel')
              ? element.parentElement.outerHTML
              : element.outerHTML;
          })(),
          css: Array.from(globalThis.document.styleSheets)
            .map((sheet) => {
              if (sheet.ownerNode?.nodeName !== 'STYLE')
                throw new Error('Expected an inline fixture stylesheet');
              return sheet.ownerNode.textContent;
            })
            .join('\n'),
        }),
        actualSelector,
      );
      const shell = (markup, css) =>
        `<!doctype html><html lang="en" data-theme="dark" data-popup-tab><head>
          <meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
          <style>${css}
            body { margin: 0 !important; background: var(--bg) !important; width: ${width}px !important; }
          </style></head><body><div id="root">${markup}</div></body></html>`;
      await approved.setContent(shell(referenceMarkup, styles));
      await captured.setContent(shell(candidate.html, candidate.css));
      for (const page of [approved, captured]) {
        await page.evaluate(() => {
          const dialog = globalThis.document.querySelector('dialog');
          if (dialog) {
            dialog.removeAttribute('open');
            dialog.showModal();
          }
          globalThis.document.activeElement?.blur();
        });
        await page.mouse.move(viewport.width - 1, viewport.height - 1);
      }
      const referenceFrame = approved.locator(refSelector);
      const actualFrame = captured.locator(actualSelector);
      await expect(referenceFrame).toBeVisible();
      await expect(actualFrame).toBeVisible();
      const differences = [];
      // Root geometry and style are always required. Dialog margins are relative
      // to the viewport, so compare panel dimensions and internal coordinates.
      const rootKeys = ['width', 'height', 'padding', 'borderRadius', 'backgroundColor'];
      for (const key of rootKeys) {
        const read = (locator) =>
          locator.evaluate(
            (element, property) => globalThis.getComputedStyle(element)[property],
            key,
          );
        const values = await Promise.all([referenceFrame, actualFrame, liveFrame].map(read));
        if (values.some((value) => value !== values[0]))
          differences.push({ key, reference: values[0], captured: values[1], live: values[2] });
      }
      for (const [leftSelector, rightSelector] of mappings) {
        const left = await inspect(
          leftSelector === refSelector ? referenceFrame : referenceFrame.locator(leftSelector),
          referenceFrame,
        );
        const right = await inspect(
          rightSelector === actualSelector ? liveFrame : liveFrame.locator(rightSelector),
          liveFrame,
        );
        const copy = await inspect(
          rightSelector === actualSelector ? actualFrame : actualFrame.locator(rightSelector),
          actualFrame,
        );
        if (JSON.stringify(right) !== JSON.stringify(copy))
          differences.push({ selector: rightSelector, live: right, captured: copy });
        if (JSON.stringify(left) !== JSON.stringify(right))
          differences.push({ selector: leftSelector, reference: left, actual: right });
      }
      const prefix = `v617-session-${state}-${width}${terminalOnly ? '-compact' : ''}`;
      const images = await Promise.all(
        [referenceFrame, actualFrame, liveFrame].map((locator, index) =>
          locator.screenshot({
            animations: 'disabled',
            caret: 'hide',
            ...(shots
              ? {
                  path: resolve(
                    shots,
                    prefix + ['-reference.png', '-actual.png', '-live.png'][index],
                  ),
                }
              : {}),
          }),
        ),
      );
      const pixelMatch = images[0].equals(images[1]);
      results.push({ state, width, viewportWidth, pixelMatch, differences });
      if (!pixelMatch || differences.length)
        failures.push(
          `${prefix}: ${differences.length} style/geometry differences; pixel match: ${pixelMatch}`,
        );
      await control.evaluate((element) => {
        element.hidden = false;
      });
    }
  }

  await actual.setViewportSize({ width: 420, height: 850 });
  await actual.reload();
  await expect(popup.locator('.pre-header')).toHaveCSS('height', '56px');
  await popup.getByRole('button', { name: 'More actions' }).click();
  await expect(popup.locator('.sm-more-menu button')).toHaveText(['Share session', 'Session history', 'Keyboard shortcuts']);
  await actual.keyboard.press('Escape');
  await expect(popup.getByRole('button', { name: 'More actions' })).toBeFocused();
  await popup.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(popup.locator('.sm-settings-menu button')).toHaveText(['AI Configuration', 'AI Behavior', 'Appearance', 'Privacy & Permissions']);
  await expect(popup.locator('.sm-more-menu')).toBeHidden();
  await actual.keyboard.press('Escape');
  await expect(popup.getByRole('button', { name: 'Settings', exact: true })).toBeFocused();

  await expect(popup.locator('.v617-qr > svg')).toHaveCSS('width', '144px');
  await popup.getByRole('button', { name: 'Hide QR code' }).click();
  await expect(popup.locator('.v617-qr')).toBeHidden();
  await popup.getByRole('button', { name: 'Show QR code' }).click();
  await expect(popup.locator('.v617-qr')).toBeVisible();
  await popup.getByText('Show full link', { exact: true }).click();
  await expect(popup.getByLabel('Session invitation URL')).toHaveValue(invitationUrl);
  await popup.getByRole('button', { name: 'Copy session link' }).click();
  await expect(popup.getByText('Session link copied.')).toBeVisible();
  await expect
    .poll(() => actual.evaluate(() => globalThis.navigator.clipboard.readText()))
    .toBe(invitationUrl);
  for (const action of ['Open overlay', 'Open Web Companion', 'Continue in popup']) {
    await popup.getByRole('button', { name: action, exact: true }).click();
    await expect(actual.locator('output')).toHaveText(action);
  }
  const endTrigger = popup.getByRole('button', { name: 'End session', exact: true });
  await endTrigger.click();
  const end = actual.getByRole('dialog', { name: 'End session for everyone?' });
  const cancel = end.getByRole('button', { name: 'Cancel' });
  const confirm = end.getByRole('button', { name: 'End session', exact: true });
  await expect(end).toBeVisible();
  await expect(cancel).toBeFocused();
  await expect(actual.locator('#root')).toHaveAttribute('inert', '');
  await actual.keyboard.press('Shift+Tab');
  await expect(confirm).toBeFocused();
  await actual.keyboard.press('Tab');
  await expect(cancel).toBeFocused();
  await actual.keyboard.press('Escape');
  await expect(end).toBeHidden();
  await expect(endTrigger).toBeFocused();
  await expect(actual.locator('#root')).not.toHaveAttribute('inert', '');
  await endTrigger.click();
  await cancel.click();
  await expect(end).toBeHidden();
  await expect(endTrigger).toBeFocused();
  await endTrigger.click();
  await confirm.click();
  await expect(actual.locator('output')).toHaveText('End session confirmed');
  await control.getByRole('button', { name: 'Toggle unavailable invitation' }).click();
  await expect(popup.getByRole('button', { name: 'Copy session link' })).toBeDisabled();
  await expect(popup.getByRole('button', { name: 'Hide QR code' })).toBeDisabled();
  await control.getByRole('button', { name: 'Toggle unavailable invitation' }).click();
  await control.getByRole('button', { name: 'Show share dialog' }).click();
  const dialog = actual.getByRole('dialog', { name: 'Share session' });
  await expect(dialog).toBeVisible();
  await actual.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await control.getByRole('button', { name: 'creating', exact: true }).click();
  await popup.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(popup.getByRole('heading', { name: 'Session ready' })).toBeVisible();
  await control.getByRole('button', { name: 'failed', exact: true }).click();
  await popup.getByRole('button', { name: 'Try again' }).click();
  await expect(popup.getByRole('heading', { name: 'Creating session…' })).toBeVisible();
  await control.getByRole('button', { name: 'disconnected', exact: true }).click();
  await popup.getByRole('button', { name: 'Reconnect session' }).click();
  await expect(popup.getByRole('heading', { name: 'Reconnecting session…' })).toBeVisible();
  await popup.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(popup.getByRole('heading', { name: 'Session disconnected' })).toBeVisible();
  await control.getByRole('button', { name: 'ended', exact: true }).click();
  await expect(popup.getByRole('heading', { name: 'Session ended' })).toBeVisible();
  await popup.getByRole('combobox', { name: 'Context profile' }).selectOption('software');
  await expect(popup.getByRole('combobox', { name: 'Context profile' })).toHaveValue('software');
  await popup.getByRole('button', { name: 'Create session' }).click();
  await expect(popup.getByRole('heading', { name: 'Creating session…' })).toBeVisible();
  log('V6.17 Batch 03 screen comparisons:', results.length);
  log('V6.17 Batch 03 discrepancies:', failures);
  assert.deepEqual(pageErrors, []);
  assert.equal(failures.length, 0, failures.join('\n'));
} finally {
  if (shots) {
    await writeFile(
      resolve(shots, 'v617-session-measurements.json'),
      JSON.stringify({ results, failures, pageErrors }, null, 2),
    );
  }
  await browser?.close();
  vite.kill();
}
